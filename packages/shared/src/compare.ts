import { z } from 'zod';
import { OFFER_CONDITIONS, OFFER_SOURCES, OFFER_TYPES, type OfferSource } from './offers.js';
import { PROVIDER_KINDS, nearbyQuerySchema, type ProviderKind } from './providers.js';

/**
 * Comparing every way to get one edition (N6): borrow, buy new or used, rent, nearby or online.
 * The rule, in order: an offer we can stand behind (in stock and recently confirmed) first, then
 * the nearest distance band, then the lowest price, then the most recently confirmed.
 */

/** Distance bands in km. Inside a band, price decides: 1.2 km at ₹150 beats 0.8 km at ₹220. */
export const DISTANCE_BANDS_KM = [2, 5, 10, Infinity] as const;
export const DISTANCE_BAND_LABELS = [
  'Within 2 km',
  '2 to 5 km',
  '5 to 10 km',
  'More than 10 km',
] as const;

/** Places further than this are not compared: nobody crosses a city for one book. */
export const COMPARE_RADIUS_KM = 50;
export const COMPARE_MAX_PHYSICAL = 15;
export const COMPARE_MAX_ONLINE = 10;

/**
 * After this long without a confirmation an offer is shown as "may have changed" and ranked
 * after fresh ones. Software that sends changes as they happen (webhooks, feeds) is held to a
 * tighter promise than a person confirming by hand or a weekly file.
 */
export const STALE_AFTER_HOURS: Record<OfferSource, number> = {
  portal: 7 * 24,
  csv: 7 * 24,
  webhook: 48,
  sync: 48,
};

/** Offers not confirmed for this long are not shown at all: we never claim stock that old. */
export const HIDE_AFTER_DAYS = 30;

const ONLINE_KINDS: readonly ProviderKind[] = ['online-new', 'online-used', 'rental'];
export const isOnlineKind = (kind: ProviderKind) => ONLINE_KINDS.includes(kind);

export const compareQuerySchema = z
  .object({
    lat: nearbyQuerySchema.shape.lat.optional(),
    lng: nearbyQuerySchema.shape.lng.optional(),
  })
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), 'give both lat and lng');
export type CompareQuery = z.infer<typeof compareQuerySchema>;

/** One live offer as stored: no distance yet, so it can be cached for everyone. */
export const liveOfferSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(OFFER_TYPES),
  pricePaise: z.number().int(),
  depositPaise: z.number().int().nullable(),
  rentalDays: z.number().int().nullable(),
  condition: z.enum(OFFER_CONDITIONS).nullable(),
  copies: z.number().int().nullable(),
  note: z.string().nullable(),
  url: z.string().nullable(),
  source: z.enum(OFFER_SOURCES),
  sourceUpdatedAt: z.string(),
  lastVerifiedAt: z.string(),
  provider: z.object({
    slug: z.string(),
    name: z.string(),
    kind: z.enum(PROVIDER_KINDS),
    area: z.string().nullable(),
    city: z.string().nullable(),
    website: z.string().nullable(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
  }),
});
export type LiveOffer = z.infer<typeof liveOfferSchema>;

export const comparedOfferSchema = liveOfferSchema.extend({
  /** Straight-line km from the family's point; null online or when no point was given. */
  distanceKm: z.number().nullable(),
  /** Index into DISTANCE_BANDS_KM; null online or without a point. */
  band: z.number().int().nullable(),
  stale: z.boolean(),
  staleAfterHours: z.number().int(),
});
export type ComparedOffer = z.infer<typeof comparedOfferSchema>;

export const compareResponseSchema = z.object({
  isbn13: z.string(),
  /** Places you can go to, in rank order. */
  physical: z.array(comparedOfferSchema),
  /** Online sellers and rental services, cheapest first. */
  online: z.array(comparedOfferSchema),
  /** Ids of the nearest fresh offer and the cheapest fresh way to own the book. */
  nearestId: z.string().nullable(),
  cheapestToOwnId: z.string().nullable(),
});
export type CompareResponse = z.infer<typeof compareResponseSchema>;

const EARTH_RADIUS_KM = 6371.0088;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in km (haversine); within 0.5% of PostGIS's geography distance. */
export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function distanceBand(km: number): number {
  return DISTANCE_BANDS_KM.findIndex((max) => km <= max);
}

export function isStaleOffer(offer: Pick<LiveOffer, 'source' | 'lastVerifiedAt'>, now: Date) {
  const age = now.getTime() - new Date(offer.lastVerifiedAt).getTime();
  return age > STALE_AFTER_HOURS[offer.source] * 3_600_000;
}

const byFreshness = (a: ComparedOffer, b: ComparedOffer) =>
  Number(a.stale) - Number(b.stale) ||
  new Date(b.lastVerifiedAt).getTime() - new Date(a.lastVerifiedAt).getTime();

/** Ranks the live offers of one edition for one point (or none). Pure: same input, same order. */
export function rankOffers(
  isbn13: string,
  offers: LiveOffer[],
  origin: { lat: number; lng: number } | null,
  now: Date,
): CompareResponse {
  const compared: ComparedOffer[] = offers.map((offer) => {
    const { lat, lng } = offer.provider;
    const km = origin && lat !== null && lng !== null ? distanceKm(origin, { lat, lng }) : null;
    return {
      ...offer,
      distanceKm: km === null ? null : Math.round(km * 10) / 10,
      band: km === null ? null : distanceBand(km),
      stale: isStaleOffer(offer, now),
      staleAfterHours: STALE_AFTER_HOURS[offer.source],
    };
  });

  const physical = compared
    .filter((o) => !isOnlineKind(o.provider.kind))
    .filter((o) => o.distanceKm === null || o.distanceKm <= COMPARE_RADIUS_KM)
    .sort(
      (a, b) =>
        Number(a.stale) - Number(b.stale) ||
        (a.band ?? DISTANCE_BANDS_KM.length) - (b.band ?? DISTANCE_BANDS_KM.length) ||
        a.pricePaise - b.pricePaise ||
        byFreshness(a, b) ||
        (a.distanceKm ?? 0) - (b.distanceKm ?? 0) ||
        a.provider.name.localeCompare(b.provider.name),
    )
    .slice(0, COMPARE_MAX_PHYSICAL);

  const online = compared
    .filter((o) => isOnlineKind(o.provider.kind))
    .sort(
      (a, b) =>
        Number(a.stale) - Number(b.stale) ||
        a.pricePaise - b.pricePaise ||
        byFreshness(a, b) ||
        a.provider.name.localeCompare(b.provider.name),
    )
    .slice(0, COMPARE_MAX_ONLINE);

  const fresh = [...physical, ...online].filter((o) => !o.stale);
  const nearest = fresh
    .filter((o) => o.distanceKm !== null)
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0))[0];
  const cheapestToOwn = fresh
    .filter((o) => o.type === 'new' || o.type === 'used')
    .sort((a, b) => a.pricePaise - b.pricePaise || (a.distanceKm ?? 0) - (b.distanceKm ?? 0))[0];

  return {
    isbn13,
    physical,
    online,
    nearestId: nearest?.id ?? null,
    cheapestToOwnId: cheapestToOwn?.id ?? null,
  };
}
