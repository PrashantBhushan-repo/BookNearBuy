import { STALE_AFTER_HOURS, type NearbyStock, type OfferSource } from '@booknearbuy/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

interface Point {
  lat: number;
  lng: number;
}

interface StockRow extends Record<string, unknown> {
  work_id: string;
  places: number;
  borrow_m: number | null;
  cheapest_type: 'new' | 'used' | 'rent' | null;
  cheapest_paise: number | null;
  cheapest_m: number | null;
}

const UUID = /^[0-9a-f-]{36}$/;

/**
 * Each source's freshness limit as a small VALUES table, built from the same constants the book
 * page uses (N6), so "fresh" means exactly the same thing in both places.
 */
function freshnessLimits(): SQL {
  const rows = (Object.entries(STALE_AFTER_HOURS) as [OfferSource, number][]).map(
    ([source, hours]) => sql`(${source}, ${hours}::int)`,
  );
  return sql`(values ${sql.join(rows, sql`, `)}) as limits(source, hours)`;
}

/** The fresh, in-stock copies near a point; shared by both queries below. */
function freshNearby(point: Point, radiusKm: number, now: Date, filter: SQL): SQL {
  return sql`
    with here as (
      select ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography as g
    ),
    fresh as (
      select e.work_id, p.id as provider_id, o.type, o.price_paise,
        ST_Distance(p.location, here.g) as metres
      from offers o
      join providers p on p.id = o.provider_id
      join editions e on e.id = o.edition_id
      join works w on w.id = e.work_id
      join ${freshnessLimits()} on limits.source = o.source
      cross join here
      where o.in_stock
        and not p.hidden
        and w.hidden_at is null
        and p.location is not null
        and ST_DWithin(p.location, here.g, ${radiusKm * 1000})
        and o.last_verified_at >= ${now.toISOString()}::timestamptz - make_interval(hours => limits.hours)
        ${filter}
    )`;
}

const STOCK_SELECT = sql`
  select work_id::text as work_id,
    count(distinct provider_id)::int as places,
    min(metres) filter (where type = 'borrow') as borrow_m,
    (array_agg(type order by price_paise, metres) filter (where type <> 'borrow'))[1] as cheapest_type,
    (array_agg(price_paise order by price_paise, metres) filter (where type <> 'borrow'))[1] as cheapest_paise,
    (array_agg(metres order by price_paise, metres) filter (where type <> 'borrow'))[1] as cheapest_m
  from fresh
  group by work_id`;

const toStock = (row: StockRow): NearbyStock => ({
  workId: row.work_id,
  places: row.places,
  borrowKm: row.borrow_m === null ? null : Number(row.borrow_m) / 1000,
  cheapest:
    row.cheapest_type && row.cheapest_paise !== null && row.cheapest_m !== null
      ? {
          type: row.cheapest_type,
          pricePaise: Number(row.cheapest_paise),
          km: Number(row.cheapest_m) / 1000,
        }
      : null,
});

/**
 * Which of these books a shop or library near the point has on its shelf right now (R8): in
 * stock, confirmed within its source's freshness limit (never stale stock), at a visible place,
 * for a visible book. One query using the GiST index on providers.location. The point is used
 * for this query only and not kept.
 */
export async function nearbyStock(
  db: Db,
  point: Point,
  workIds: readonly string[],
  options: { radiusKm: number; now: Date },
): Promise<Map<string, NearbyStock>> {
  const ids = [...new Set(workIds)].filter((id) => UUID.test(id));
  if (ids.length === 0) return new Map();
  const filter = sql`and e.work_id in (${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
  const result = await db.execute<StockRow>(
    sql`${freshNearby(point, options.radiusKm, options.now, filter)} ${STOCK_SELECT}`,
  );
  return new Map(result.rows.map((row) => [row.work_id, toStock(row)]));
}

/**
 * Books for an age that are on a shelf near the point, most widely available first, then the
 * nearest. With `borrowOnly`, only library copies count ("Borrow free nearby").
 */
export async function booksNearby(
  db: Db,
  point: Point,
  options: { age: number; borrowOnly: boolean; limit: number; radiusKm: number; now: Date },
): Promise<NearbyStock[]> {
  const filter = sql`and w.age_from <= ${options.age} and w.age_to >= ${options.age}
    ${options.borrowOnly ? sql`and o.type = 'borrow'` : sql``}`;
  const result = await db.execute<StockRow>(sql`
    ${freshNearby(point, options.radiusKm, options.now, filter)}
    select * from (${STOCK_SELECT}) stock
    order by places desc, least(coalesce(borrow_m, cheapest_m), coalesce(cheapest_m, borrow_m)), work_id
    limit ${options.limit}`);
  return result.rows.map(toStock);
}
