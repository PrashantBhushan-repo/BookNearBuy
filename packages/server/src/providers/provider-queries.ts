import type {
  NearbyQuery,
  NearbyResponse,
  PincodeImportRow,
  PincodeLocation,
  ProviderDetail,
  ProviderImportRow,
  ProviderKind,
  ProviderSummary,
} from '@booknearbuy/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

const BATCH = 500;

/** A point from longitude and latitude, as PostGIS geography (metres along the earth). */
const point = (lat: number, lng: number): SQL =>
  sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;

const slugText = (text: string | null | undefined) =>
  (text ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * A readable, stable URL id: name, area or city, and the source id, e.g.
 * "crossword-dharampeth-n4410012345". Names in Devanagari have no Latin letters, so the source id
 * alone keeps such slugs unique and stable.
 */
export function providerSlug(row: Pick<ProviderImportRow, 'name' | 'area' | 'city' | 'sourceRef'>) {
  const [type = '', id = ''] = row.sourceRef.split('/');
  const ref = `${type.slice(0, 1)}${id}`.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const words = [slugText(row.name).slice(0, 50), slugText(row.area ?? row.city).slice(0, 30)]
    .filter(Boolean)
    .join('-');
  return [words || 'place', ref].filter(Boolean).join('-');
}

/**
 * Saves places from one source, in batches. A place seen again keeps its slug and is shown
 * again if it had been hidden for going missing. Returns how many were new and how many updated.
 */
export async function upsertProviders(
  db: Db,
  rows: ProviderImportRow[],
  verifiedAt = new Date(),
): Promise<{ added: number; updated: number }> {
  let added = 0;
  let updated = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const values = rows.slice(i, i + BATCH).map(
      (r) => sql`(${providerSlug(r)}, ${r.name}, ${r.kind},
        ${r.lat !== null && r.lng !== null ? point(r.lat, r.lng) : sql`null`},
        ${r.address}, ${r.area}, ${r.city}, ${r.state}, ${r.pincode}, ${r.phone}, ${r.website},
        ${r.openingHours}, ${r.source}, ${r.sourceRef}, ${r.sourceUpdatedAt}::timestamptz,
        ${verifiedAt.toISOString()}::timestamptz)`,
    );
    const result = await db.execute<{ inserted: boolean }>(sql`
      insert into providers (slug, name, kind, location, address, area, city, state, pincode,
        phone, website, opening_hours, source, source_ref, source_updated_at, last_verified_at)
      values ${sql.join(values, sql`, `)}
      on conflict (source, source_ref) do update set
        name = excluded.name, kind = excluded.kind, location = excluded.location,
        address = excluded.address, area = excluded.area, city = excluded.city,
        state = excluded.state, pincode = excluded.pincode, phone = excluded.phone,
        website = excluded.website, opening_hours = excluded.opening_hours,
        source_updated_at = excluded.source_updated_at,
        last_verified_at = excluded.last_verified_at, hidden = false, updated_at = now()
      returning (xmax = 0) as inserted`);
    for (const row of result.rows) {
      if (row.inserted) added++;
      else updated++;
    }
  }
  return { added, updated };
}

/** Hides places from a source that its latest file no longer has (closed, or deleted there). */
export async function hideMissingProviders(db: Db, source: string, before: Date): Promise<number> {
  const result = await db.execute(sql`
    update providers set hidden = true, updated_at = now()
    where source = ${source} and not hidden and last_verified_at < ${before.toISOString()}::timestamptz`);
  return result.rowCount ?? 0;
}

interface ProviderRow extends Record<string, unknown> {
  id: string;
  slug: string;
  name: string;
  kind: ProviderKind;
  area: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  distance: number | null;
  source: string;
  source_ref: string;
  source_updated_at: Date | string | null;
  last_verified_at: Date | string;
}

const summaryColumns = (distance: SQL) => sql`
  p.id, p.slug, p.name, p.kind, p.area, p.city,
  ST_Y(p.location::geometry) as lat, ST_X(p.location::geometry) as lng,
  ${distance} as distance, p.source, p.source_ref, p.source_updated_at, p.last_verified_at`;

const toSummary = (row: ProviderRow): ProviderSummary => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  kind: row.kind,
  area: row.area,
  city: row.city,
  lat: row.lat,
  lng: row.lng,
  distanceMeters: row.distance === null ? null : Math.round(row.distance),
  source: row.source,
  sourceUpdatedAt: row.source_updated_at ? new Date(row.source_updated_at).toISOString() : null,
  lastVerifiedAt: new Date(row.last_verified_at).toISOString(),
});

/**
 * Places within the radius of a point, nearest first. ST_DWithin on geography uses the GiST
 * index, so only nearby rows are read; the counts give each kind's total within the radius.
 */
export async function nearbyProviders(db: Db, query: NearbyQuery): Promise<NearbyResponse> {
  const origin = point(query.lat, query.lng);
  const within = sql`not p.hidden and p.location is not null
    and ST_DWithin(p.location, ${origin}, ${query.radius})`;
  const [found, counts] = await Promise.all([
    db.execute<ProviderRow>(sql`
      select ${summaryColumns(sql`ST_Distance(p.location, ${origin})`)}
      from providers p
      where ${within} ${query.kind ? sql`and p.kind = ${query.kind}` : sql``}
      order by distance, p.name
      limit ${query.limit}`),
    db.execute<{ kind: string; n: number }>(sql`
      select p.kind, count(*)::int as n from providers p where ${within} group by p.kind`),
  ]);
  return {
    providers: found.rows.map(toSummary),
    counts: Object.fromEntries(counts.rows.map((row) => [row.kind, row.n])),
  };
}

interface DetailRow extends ProviderRow {
  address: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  website: string | null;
  opening_hours: string | null;
}

/** Where a place can be checked or corrected at its source. */
export function sourceUrl(source: string, sourceRef: string): string | null {
  return source === 'osm' ? `https://www.openstreetmap.org/${sourceRef}` : null;
}

/** One visible place, with its distance from a point when one is given. */
export async function providerBySlug(
  db: Db,
  slug: string,
  from?: { lat: number; lng: number },
): Promise<ProviderDetail | null> {
  const distance = from ? sql`ST_Distance(p.location, ${point(from.lat, from.lng)})` : sql`null`;
  const result = await db.execute<DetailRow>(sql`
    select ${summaryColumns(distance)}, p.address, p.state, p.pincode, p.phone, p.website,
      p.opening_hours
    from providers p where p.slug = ${slug} and not p.hidden`);
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...toSummary(row),
    address: row.address,
    state: row.state,
    pincode: row.pincode,
    phone: row.phone,
    website: row.website,
    openingHours: row.opening_hours,
    sourceUrl: sourceUrl(row.source, row.source_ref),
  };
}

/** Saves PIN codes, replacing earlier values for the same code. */
export async function upsertPincodes(db: Db, rows: PincodeImportRow[]): Promise<number> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const values = rows
      .slice(i, i + BATCH)
      .map(
        (r) => sql`(${r.pincode}, ${r.place}, ${r.district}, ${r.state}, ${point(r.lat, r.lng)})`,
      );
    await db.execute(sql`
      insert into pincodes (pincode, place, district, state, location)
      values ${sql.join(values, sql`, `)}
      on conflict (pincode) do update set place = excluded.place,
        district = excluded.district, state = excluded.state, location = excluded.location`);
  }
  return rows.length;
}

export async function pincodeLocation(db: Db, pincode: string): Promise<PincodeLocation | null> {
  const result = await db.execute<{
    pincode: string;
    place: string;
    district: string | null;
    state: string | null;
    lat: number;
    lng: number;
  }>(sql`
    select pincode, place, district, state,
      ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng
    from pincodes where pincode = ${pincode}`);
  return result.rows[0] ?? null;
}

/**
 * Many OpenStreetMap places have no address. Give them the district and state of the nearest
 * PIN code centre, so a list can say "Bookshop · Nagpur". Only those: GeoNames' Indian centres
 * are estimates, and the nearest post office's name was often the wrong neighbourhood
 * (Dharampeth labelled Mankapur), so the area and PIN code are left to the source.
 */
export async function fillProviderAreas(db: Db): Promise<number> {
  const result = await db.execute(sql`
    update providers p
    set city = coalesce(p.city, near.district),
        state = coalesce(p.state, near.state),
        updated_at = now()
    from providers todo
    cross join lateral (
      select q.district, q.state from pincodes q
      order by q.location <-> todo.location limit 1
    ) near
    where p.id = todo.id and todo.location is not null
      and (todo.city is null or todo.state is null)`);
  return result.rowCount ?? 0;
}
