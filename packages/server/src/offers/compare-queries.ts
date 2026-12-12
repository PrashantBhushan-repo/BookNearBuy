import { HIDE_AFTER_DAYS, type LiveOffer } from '@booknearbuy/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

interface LiveOfferRow extends Record<string, unknown> {
  id: string;
  type: LiveOffer['type'];
  price_paise: number;
  deposit_paise: number | null;
  rental_days: number | null;
  condition: LiveOffer['condition'];
  copies: number | null;
  note: string | null;
  url: string | null;
  source: LiveOffer['source'];
  source_updated_at: string | Date;
  last_verified_at: string | Date;
  slug: string;
  name: string;
  kind: LiveOffer['provider']['kind'];
  area: string | null;
  city: string | null;
  website: string | null;
  lat: number | null;
  lng: number | null;
}

const iso = (value: string | Date) => new Date(value).toISOString();

/**
 * Every offer for one edition that a family may see (N6): in stock, confirmed within the last
 * HIDE_AFTER_DAYS, at a place that is not hidden, for a book an editor has not hidden. No
 * distance here: the list is the same for everyone, so it can be cached; distances and order
 * come from `rankOffers` for each family's point. Returns null when the ISBN is unknown.
 */
export async function liveOffersForIsbn(
  db: Db,
  isbn13: string,
  now: Date,
): Promise<LiveOffer[] | null> {
  const edition = await db.execute<{ id: string; hidden: boolean }>(sql`
    select e.id, w.hidden_at is not null as hidden
    from editions e join works w on w.id = e.work_id
    where e.isbn13 = ${isbn13} limit 1`);
  const found = edition.rows[0];
  if (!found) return null;
  if (found.hidden) return [];

  const since = new Date(now.getTime() - HIDE_AFTER_DAYS * 86_400_000).toISOString();
  const result = await db.execute<LiveOfferRow>(sql`
    select o.id, o.type, o.price_paise, o.deposit_paise, o.rental_days, o.condition, o.copies,
      o.note, o.url, o.source, o.source_updated_at, o.last_verified_at,
      p.slug, p.name, p.kind, p.area, p.city, p.website,
      ST_Y(p.location::geometry) as lat, ST_X(p.location::geometry) as lng
    from offers o join providers p on p.id = o.provider_id
    where o.edition_id = ${found.id}
      and o.in_stock
      and o.last_verified_at >= ${since}::timestamptz
      and not p.hidden
    order by o.id`);

  return result.rows.map((r) => ({
    id: r.id,
    type: r.type,
    pricePaise: r.price_paise,
    depositPaise: r.deposit_paise,
    rentalDays: r.rental_days,
    condition: r.condition,
    copies: r.copies,
    note: r.note,
    url: r.url,
    source: r.source,
    sourceUpdatedAt: iso(r.source_updated_at),
    lastVerifiedAt: iso(r.last_verified_at),
    provider: {
      slug: r.slug,
      name: r.name,
      kind: r.kind,
      area: r.area,
      city: r.city,
      website: r.website,
      lat: r.lat,
      lng: r.lng,
    },
  }));
}
