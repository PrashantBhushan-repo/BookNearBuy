/**
 * Reads the places directory (stage N1) for the pages. Runs on the server only.
 * The point distances are measured from is sent to our own API for one request, rounded to
 * about 100 m, and never cached, logged or stored.
 */
import 'server-only';
import {
  DEFAULT_ORIGIN,
  PHYSICAL_KINDS,
  nearbyResponseSchema,
  pincodeLocationSchema,
  pincodeSchema,
  providerDetailSchema,
  roundCoordinate,
  type NearbyResponse,
  type PincodeLocation,
  type ProviderDetail,
  type ProviderKind,
} from '@booknearbuy/shared';
import type { z } from 'zod';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3001';

export type PlaceKind = (typeof PHYSICAL_KINDS)[number];

export const KIND_LABEL: Record<PlaceKind, string> = {
  library: 'Library',
  bookstore: 'Bookshop',
  stall: 'Book stall',
};
/** Every kind of provider, online ones included (N5 syncs add online sellers and rentals). */
export const PROVIDER_KIND_LABEL: Record<ProviderKind, string> = {
  ...KIND_LABEL,
  'online-new': 'Online, new books',
  'online-used': 'Online, used books',
  rental: 'Rental service',
};

export const KIND_PLURAL: Record<PlaceKind, string> = {
  library: 'Libraries',
  bookstore: 'Bookshops',
  stall: 'Book stalls',
};

/** Where distances are measured from, and the words for it. */
export interface Origin {
  lat: number;
  lng: number;
  label: string;
  /** How the point was chosen: shown so the family knows what the distances mean. */
  from: 'pincode' | 'device' | 'default';
  pincode?: string;
}

/** Results depend on the visitor's point, so nothing here is cached. */
async function fetchJson<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const response = await fetch(`${API_URL}/api/v1${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`API answered ${response.status}`);
    return schema.parse(await response.json());
  } catch (error) {
    // The path holds a rounded point at most; still, keep it out of the log.
    console.warn(`Places API unavailable: ${(error as Error).message}`);
    return null;
  }
}

export function lookupPincode(pincode: string): Promise<PincodeLocation | null> {
  return fetchJson(`/locations/pincode/${pincode}`, pincodeLocationSchema);
}

/** "21.146,79.083" from the address bar, checked and rounded; anything else is ignored. */
export function parseNear(value: string | undefined): { lat: number; lng: number } | null {
  const match = value?.match(/^(-?\d{1,2}(?:\.\d+)?),(-?\d{2}(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (lat < 6 || lat > 38 || lng < 68 || lng > 98) return null;
  return { lat: roundCoordinate(lat), lng: roundCoordinate(lng) };
}

/** Works out the origin from ?pin= or ?near=, falling back to Sitabuldi, Nagpur. */
export async function resolveOrigin(params: {
  pin?: string;
  near?: string;
}): Promise<{ origin: Origin; pinNotFound?: string }> {
  if (params.pin && pincodeSchema.safeParse(params.pin).success) {
    const found = await lookupPincode(params.pin);
    if (found) {
      const town = found.district && found.district !== found.place ? `, ${found.district}` : '';
      return {
        origin: {
          lat: found.lat,
          lng: found.lng,
          label: `${found.place}${town}`,
          from: 'pincode',
          pincode: found.pincode,
        },
      };
    }
    return { origin: { ...DEFAULT_ORIGIN, from: 'default' }, pinNotFound: params.pin };
  }
  const near = parseNear(params.near);
  if (near) return { origin: { ...near, label: 'your location', from: 'device' } };
  return { origin: { ...DEFAULT_ORIGIN, from: 'default' } };
}

export function nearbyPlaces(
  origin: Origin,
  options: { kind?: PlaceKind; radius?: number; limit?: number },
): Promise<NearbyResponse | null> {
  const query = new URLSearchParams({
    lat: String(origin.lat),
    lng: String(origin.lng),
    radius: String(options.radius ?? 10_000),
    limit: String(options.limit ?? 30),
  });
  if (options.kind) query.set('kind', options.kind);
  return fetchJson(`/providers/near?${query}`, nearbyResponseSchema);
}

export function placeBySlug(
  slug: string,
  from?: { lat: number; lng: number },
): Promise<ProviderDetail | null> {
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return Promise.resolve(null);
  const query = from ? `?lat=${from.lat}&lng=${from.lng}` : '';
  return fetchJson(`/providers/${slug}${query}`, providerDetailSchema);
}

/** Keeps the chosen point when moving between the list, the tabs and a place. */
export function originQuery(origin: Origin): string {
  if (origin.from === 'pincode' && origin.pincode) return `pin=${origin.pincode}`;
  if (origin.from === 'device') return `near=${origin.lat},${origin.lng}`;
  return '';
}

/**
 * Directions on openstreetmap.org with only the destination filled in: the family's own point
 * never goes to another site in a link we build.
 */
export function directionsUrl(place: { lat: number; lng: number }): string {
  return `https://www.openstreetmap.org/directions?route=%3B${place.lat}%2C${place.lng}`;
}

/** The place on the OpenStreetMap map, to see the streets around it. */
export function mapUrl(place: { lat: number; lng: number }): string {
  return `https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lng}#map=18/${place.lat}/${place.lng}`;
}
