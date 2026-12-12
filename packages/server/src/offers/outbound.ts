import {
  HIDE_AFTER_DAYS,
  OUTBOUND_ACTIONS,
  outboundCountsKey,
  type OutboundAction,
  type OutboundReport,
} from '@booknearbuy/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Redis } from 'ioredis';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

/**
 * Families sent to a place (N7), as totals only. A click adds one to a Redis hash for the UTC
 * day; the worker copies the hash into `outbound_daily`. Nothing identifies who clicked.
 */

/** Long enough for the worker to copy a day many times after it ends. */
export const OUTBOUND_COUNTS_TTL_SECONDS = 3 * 86_400;
/** The worker copies the totals this often. */
export const OUTBOUND_FLUSH_MINUTES = 5;

export interface OutboundClick {
  providerId: string;
  editionId: string;
  action: OutboundAction;
}

export interface OutboundDay extends OutboundClick {
  day: string;
  clicks: number;
}

export async function countOutbound(
  redis: Redis,
  click: OutboundClick,
  now = new Date(),
): Promise<void> {
  const key = outboundCountsKey(now.toISOString().slice(0, 10));
  await redis
    .pipeline()
    .hincrby(key, `${click.providerId}|${click.editionId}|${click.action}`, 1)
    .expire(key, OUTBOUND_COUNTS_TTL_SECONDS)
    .exec();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isAction = (value: string | undefined): value is OutboundAction =>
  (OUTBOUND_ACTIONS as readonly string[]).includes(value ?? '');

/** A day's hash as rows; fields that are not "<uuid>|<uuid>|<action>" are skipped. */
export function parseOutboundHash(day: string, hash: Record<string, string>): OutboundDay[] {
  const rows: OutboundDay[] = [];
  for (const [field, value] of Object.entries(hash)) {
    const [providerId, editionId, action] = field.split('|');
    if (!providerId || !editionId || !UUID.test(providerId) || !UUID.test(editionId)) continue;
    if (!isAction(action)) continue;
    const clicks = Number.parseInt(value, 10);
    if (clicks > 0) rows.push({ day, providerId, editionId, action, clicks });
  }
  return rows;
}

export async function readOutboundDay(redis: Redis, day: string): Promise<OutboundDay[]> {
  return parseOutboundHash(day, await redis.hgetall(outboundCountsKey(day)));
}

/**
 * Saves day totals. Redis holds each day's running total, so saving again is safe; GREATEST
 * keeps a count from going down if Redis was emptied during the day. Rows for a place or
 * edition deleted since the click are dropped instead of failing the whole batch.
 */
export async function saveOutboundDays(db: Db, rows: readonly OutboundDay[]): Promise<number> {
  if (rows.length === 0) return 0;
  const values = rows.map(
    (r) =>
      sql`(${r.day}::date, ${r.providerId}::uuid, ${r.editionId}::uuid, ${r.action}, ${r.clicks}::int)`,
  );
  const result = await db.execute(sql`
    insert into outbound_daily as d (day, provider_id, edition_id, action, clicks)
    select v.day, v.provider_id, v.edition_id, v.action, v.clicks
    from (values ${sql.join(values, sql`, `)}) as v(day, provider_id, edition_id, action, clicks)
    where exists (select 1 from providers p where p.id = v.provider_id)
      and exists (select 1 from editions e where e.id = v.edition_id)
    on conflict (day, provider_id, edition_id, action)
    do update set clicks = greatest(d.clicks, excluded.clicks)`);
  return result.rowCount ?? 0;
}

export async function pruneOutbound(db: Db, keepDays = 400): Promise<number> {
  const result = await db.execute(
    sql`delete from outbound_daily where day < current_date - ${keepDays}::int`,
  );
  return result.rowCount ?? 0;
}

/** What one place's manager sees: totals for the last `days` days and the most-asked books. */
export async function outboundReport(
  db: Db,
  providerId: string,
  days: number,
  now = new Date(),
): Promise<OutboundReport> {
  const since = new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const [totals, books] = await Promise.all([
    db.execute<{ action: OutboundAction; clicks: number }>(sql`
      select action, sum(clicks)::int as clicks from outbound_daily
      where provider_id = ${providerId} and day >= ${since}::date
      group by action`),
    db.execute<{ title: string; slug: string; isbn13: string | null; clicks: number }>(sql`
      select coalesce(e.title, w.title) as title, w.slug, e.isbn13, sum(d.clicks)::int as clicks
      from outbound_daily d
      join editions e on e.id = d.edition_id
      join works w on w.id = e.work_id
      where d.provider_id = ${providerId} and d.day >= ${since}::date
      group by e.id, w.id
      order by clicks desc, title
      limit 5`),
  ]);
  const total = (action: OutboundAction) =>
    totals.rows.find((r) => r.action === action)?.clicks ?? 0;
  return {
    days,
    directions: total('directions'),
    website: total('website'),
    books: books.rows.map((b) => ({
      title: b.title,
      workSlug: b.slug,
      isbn13: b.isbn13,
      clicks: b.clicks,
    })),
    updatedEveryMinutes: OUTBOUND_FLUSH_MINUTES,
  };
}

/** One offer as the redirect needs it, and whether a family may still be sent to it. */
export interface OutboundOffer {
  id: string;
  providerId: string;
  editionId: string;
  workSlug: string;
  url: string | null;
  provider: { slug: string; website: string | null; lat: number | null; lng: number | null };
  /** In stock, confirmed within HIDE_AFTER_DAYS, place and book not hidden: what N6 shows. */
  live: boolean;
}

interface OutboundRow extends Record<string, unknown> {
  id: string;
  provider_id: string;
  edition_id: string;
  work_slug: string;
  url: string | null;
  slug: string;
  website: string | null;
  lat: number | null;
  lng: number | null;
  live: boolean;
}

/** null when no offer has this id (deleted, or never existed). One primary-key lookup. */
export async function findOutboundOffer(
  db: Db,
  offerId: string,
  now = new Date(),
): Promise<OutboundOffer | null> {
  const since = new Date(now.getTime() - HIDE_AFTER_DAYS * 86_400_000).toISOString();
  const result = await db.execute<OutboundRow>(sql`
    select o.id, o.provider_id, o.edition_id, w.slug as work_slug, o.url,
      p.slug, p.website, ST_Y(p.location::geometry) as lat, ST_X(p.location::geometry) as lng,
      (o.in_stock and o.last_verified_at >= ${since}::timestamptz
        and not p.hidden and w.hidden_at is null) as live
    from offers o
    join providers p on p.id = o.provider_id
    join editions e on e.id = o.edition_id
    join works w on w.id = e.work_id
    where o.id = ${offerId}`);
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    providerId: row.provider_id,
    editionId: row.edition_id,
    workSlug: row.work_slug,
    url: row.url,
    provider: { slug: row.slug, website: row.website, lat: row.lat, lng: row.lng },
    live: row.live,
  };
}
