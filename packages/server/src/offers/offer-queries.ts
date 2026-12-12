import type { Offer, OfferPatch, OfferSource, OfferType } from '@booknearbuy/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { coverPath } from '../catalog/catalog-queries.js';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

/** An offer whose edition is already known: what every source (portal, CSV, feed) turns into. */
export interface ResolvedOffer {
  editionId: string;
  type: OfferType;
  pricePaise: number;
  depositPaise: number | null;
  rentalDays: number | null;
  condition: string | null;
  copies: number | null;
  inStock: boolean;
  note: string | null;
  /** This book on the place's own website (N7); null when the source gave none. */
  url: string | null;
}

/** The columns that, when they change, mean the place changed the offer. */
const CHANGED = sql`(o.price_paise, o.deposit_paise, o.rental_days, o.condition, o.copies,
    o.in_stock, o.note, o.url)
  is distinct from (excluded.price_paise, excluded.deposit_paise, excluded.rental_days,
    excluded.condition, excluded.copies, excluded.in_stock, excluded.note, excluded.url)`;

/**
 * The single write path for offers. Every source calls this (the portal now; CSV, webhooks and
 * syncs later), so validation, freshness and cache clearing live in one place.
 *
 * One row per place, edition and type: saving again updates it. `last_verified_at` always moves
 * to `at` (the place has just told us); `source_updated_at` moves only when something changed.
 *
 * `onlyIfNewer` (webhooks, N4): messages can arrive out of order, so an offer we already know
 * as of a later time is left alone. Skipped offers are not in the result.
 */
export async function upsertOffers(
  db: Db,
  providerId: string,
  rows: readonly ResolvedOffer[],
  source: OfferSource,
  at: Date,
  options: { onlyIfNewer?: boolean } = {},
): Promise<{ id: string; created: boolean; changed: boolean }[]> {
  if (!rows.length) return [];
  const when = at.toISOString();
  const values = rows.map(
    (r) => sql`(${providerId}::uuid, ${r.editionId}::uuid, ${r.type}, ${r.pricePaise},
      ${r.depositPaise}::int, ${r.rentalDays}::smallint, ${r.condition}, ${r.copies}::smallint,
      ${r.inStock}, ${r.note}, ${r.url}, ${source}, ${when}::timestamptz, ${when}::timestamptz)`,
  );
  const result = await db.execute<{ id: string; created: boolean; changed: boolean }>(sql`
    insert into offers as o (provider_id, edition_id, type, price_paise, deposit_paise,
      rental_days, condition, copies, in_stock, note, url, source, source_updated_at,
      last_verified_at)
    values ${sql.join(values, sql`, `)}
    on conflict (provider_id, edition_id, type) do update set
      price_paise = excluded.price_paise,
      deposit_paise = excluded.deposit_paise,
      rental_days = excluded.rental_days,
      condition = excluded.condition,
      copies = excluded.copies,
      in_stock = excluded.in_stock,
      note = excluded.note,
      url = excluded.url,
      source = excluded.source,
      source_updated_at = case when ${CHANGED} then excluded.source_updated_at
                               else o.source_updated_at end,
      last_verified_at = excluded.last_verified_at,
      updated_at = now()
    ${options.onlyIfNewer ? sql`where o.last_verified_at <= excluded.last_verified_at` : sql``}
    returning o.id, (xmax = 0) as created, (o.source_updated_at = ${when}::timestamptz) as changed`);
  return result.rows;
}

/** Changes one offer of one place. Returns null when the offer is not that place's. */
export async function updateOffer(
  db: Db,
  providerId: string,
  offerId: string,
  patch: OfferPatch,
  at: Date,
): Promise<boolean> {
  const columns: Record<keyof OfferPatch, string> = {
    pricePaise: 'price_paise',
    depositPaise: 'deposit_paise',
    rentalDays: 'rental_days',
    condition: 'condition',
    copies: 'copies',
    inStock: 'in_stock',
    note: 'note',
    url: 'url',
  };
  const sets: SQL[] = (Object.keys(patch) as (keyof OfferPatch)[]).map(
    (key) => sql`${sql.raw(columns[key])} = ${patch[key] ?? null}`,
  );
  const when = at.toISOString();
  const result = await db.execute(sql`
    update offers set ${sql.join(sets, sql`, `)},
      source = 'portal', source_updated_at = ${when}::timestamptz,
      last_verified_at = ${when}::timestamptz, updated_at = now()
    where id = ${offerId} and provider_id = ${providerId}`);
  return (result.rowCount ?? 0) > 0;
}

export async function deleteOffer(db: Db, providerId: string, offerId: string): Promise<boolean> {
  const result = await db.execute(
    sql`delete from offers where id = ${offerId} and provider_id = ${providerId}`,
  );
  return (result.rowCount ?? 0) > 0;
}

/** "Everything is still right": the place confirms all its offers without changing them. */
export async function confirmOffers(db: Db, providerId: string, at: Date): Promise<number> {
  const result = await db.execute(sql`
    update offers set last_verified_at = ${at.toISOString()}::timestamptz
    where provider_id = ${providerId}`);
  return result.rowCount ?? 0;
}

interface OfferRow extends Record<string, unknown> {
  id: string;
  provider_id: string;
  edition_id: string;
  isbn13: string | null;
  work_slug: string;
  title: string;
  authors: string[] | null;
  has_cover: boolean;
  type: Offer['type'];
  price_paise: number;
  deposit_paise: number | null;
  rental_days: number | null;
  condition: Offer['condition'];
  copies: number | null;
  in_stock: boolean;
  note: string | null;
  url: string | null;
  source: Offer['source'];
  source_updated_at: string | Date;
  last_verified_at: string | Date;
}

const iso = (value: string | Date) => new Date(value).toISOString();

const toOffer = (row: OfferRow): Offer => ({
  id: row.id,
  providerId: row.provider_id,
  editionId: row.edition_id,
  isbn13: row.isbn13,
  workSlug: row.work_slug,
  title: row.title,
  authors: row.authors ?? [],
  coverThumb: row.has_cover ? coverPath(row.edition_id, 'thumb') : null,
  type: row.type,
  pricePaise: row.price_paise,
  depositPaise: row.deposit_paise,
  rentalDays: row.rental_days,
  condition: row.condition,
  copies: row.copies,
  inStock: row.in_stock,
  note: row.note,
  url: row.url,
  source: row.source,
  sourceUpdatedAt: iso(row.source_updated_at),
  lastVerifiedAt: iso(row.last_verified_at),
});

const OFFER_SELECT = sql`
  select o.id, o.provider_id, o.edition_id, e.isbn13, w.slug as work_slug,
    coalesce(e.title, w.title) as title, a.names as authors,
    exists (select 1 from covers c where c.edition_id = e.id and c.status = 'stored') as has_cover,
    o.type, o.price_paise, o.deposit_paise, o.rental_days, o.condition, o.copies, o.in_stock,
    o.note, o.url, o.source, o.source_updated_at, o.last_verified_at
  from offers o
  join editions e on e.id = o.edition_id
  join works w on w.id = e.work_id
  left join lateral (
    select array_agg(au.name order by wa.position) as names
    from work_authors wa join authors au on au.id = wa.author_id
    where wa.work_id = w.id
  ) a on true`;

export const OFFER_PAGE_SIZE = 25;

/** One place's offers for its portal, newest change first, optionally filtered by title or ISBN. */
export async function listProviderOffers(
  db: Db,
  providerId: string,
  query: { q?: string; page: number },
): Promise<{ offers: Offer[]; total: number }> {
  const filters: SQL[] = [sql`o.provider_id = ${providerId}`];
  const q = query.q?.trim();
  if (q) {
    // Only digits, hyphens and spaces ("978-0-14"): part of an ISBN. Anything else: a title.
    const digits = q.replace(/[\s-]/g, '');
    filters.push(
      /^\d{3,13}$/.test(digits)
        ? sql`e.isbn13 like ${`%${digits}%`}`
        : sql`(w.title ilike ${`%${q}%`} or e.title ilike ${`%${q}%`})`,
    );
  }
  const where = sql.join(filters, sql` and `);
  const [page, count] = await Promise.all([
    db.execute<OfferRow>(sql`${OFFER_SELECT} where ${where}
      order by o.source_updated_at desc, o.id
      limit ${OFFER_PAGE_SIZE} offset ${(query.page - 1) * OFFER_PAGE_SIZE}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from offers o
      join editions e on e.id = o.edition_id join works w on w.id = e.work_id where ${where}`),
  ]);
  return { offers: page.rows.map(toOffer), total: count.rows[0]?.n ?? 0 };
}

export async function getOffer(db: Db, offerId: string): Promise<Offer | null> {
  const result = await db.execute<OfferRow>(sql`${OFFER_SELECT} where o.id = ${offerId}`);
  const row = result.rows[0];
  return row ? toOffer(row) : null;
}

/** The edition an ISBN-13 names, if it is in the catalogue (hidden books included). */
export async function editionIdByIsbn(db: Db, isbn13: string): Promise<string | null> {
  const result = await db.execute<{ id: string }>(
    sql`select id from editions where isbn13 = ${isbn13}`,
  );
  return result.rows[0]?.id ?? null;
}
