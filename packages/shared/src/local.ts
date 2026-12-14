import { z } from 'zod';
import { latitude, longitude, roundCoordinate } from './providers.js';

/**
 * Local availability in recommendations (stage R8): which recommended books a shop or library
 * near the family has on its shelf, and how that nudges the shelves. Pure code, shared by the
 * API and tests. The family's point is never stored: it arrives rounded with each request.
 */

/** "Near you" means within this distance in a straight line. */
export const NEARBY_RADIUS_KM = 5;

/** A book on a shelf moves up at most this many places for being available nearby. */
export const MAX_LIFT = 3;

/** Optional point for the home and child feeds: both or neither, rounded to about 100 m. */
export const feedLocationShape = {
  lat: latitude.transform(roundCoordinate).optional(),
  lng: longitude.transform(roundCoordinate).optional(),
};

export const hasBothOrNeither = (value: { lat?: number; lng?: number }) =>
  (value.lat === undefined) === (value.lng === undefined);

export const nearbyStockSchema = z.object({
  workId: z.uuid(),
  /** Places within the radius with a fresh, in-stock copy. */
  places: z.number().int().positive(),
  /** Distance to the nearest library copy, or null when no library has one. */
  borrowKm: z.number().nullable(),
  /** The cheapest copy to buy or rent nearby, with its type and distance. */
  cheapest: z
    .object({
      type: z.enum(['new', 'used', 'rent']),
      pricePaise: z.number().int().nonnegative(),
      km: z.number(),
    })
    .nullable(),
});
export type NearbyStock = z.infer<typeof nearbyStockSchema>;

/**
 * Moves books available nearby up a shelf, gently: each lifts at most `maxLift` places, books
 * available nearby keep their order among themselves, and nothing is removed. A book that is
 * only online is never pushed off a shelf (boost, never filter).
 */
export function boostAvailable<T>(
  items: readonly T[],
  isAvailable: (item: T) => boolean,
  maxLift: number = MAX_LIFT,
): T[] {
  return items
    .map((item, index) => ({ item, index, key: index - (isAvailable(item) ? maxLift + 0.5 : 0) }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(({ item }) => item);
}

/** "650 m", "1.4 km", "12 km". */
export function shortDistance(km: number): string {
  // Round first, so 0.9997 km reads "1.0 km", never "1000 m".
  const metres = Math.max(100, Math.round(km * 10) * 100);
  if (metres < 1000) return `${metres} m`;
  return km < 9.95 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(km)} km`;
}

const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** The line under a book on a shelf: "Borrow free · 1.4 km" or "₹180 used · 3.2 km". */
export function nearbyNote(stock: NearbyStock): string {
  if (stock.borrowKm !== null) return `Borrow free · ${shortDistance(stock.borrowKm)}`;
  const offer = stock.cheapest;
  if (!offer) return `On a shelf ${shortDistance(NEARBY_RADIUS_KM)} or less away`;
  const price = rupees(offer.pricePaise);
  const what = offer.type === 'rent' ? `Rent for ${price}` : `${price} ${offer.type}`;
  return `${what} · ${shortDistance(offer.km)}`;
}
