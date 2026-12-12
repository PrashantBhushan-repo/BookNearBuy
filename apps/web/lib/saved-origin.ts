'use client';

import { DEFAULT_ORIGIN, pincodeLocationSchema, roundCoordinate } from '@booknearbuy/shared';
import { z } from 'zod';
import { useLocalValue } from './local-value';

/**
 * The point distances are measured from, kept in this browser only (localStorage). It is sent
 * to our API with each places request, rounded to about 100 m, and never stored on a server.
 */
export const savedOriginSchema = z.object({
  label: z.string().max(120),
  lat: z.number(),
  lng: z.number(),
  pincode: z.string().optional(),
});
export type SavedOrigin = z.infer<typeof savedOriginSchema>;

const STORAGE_KEY = 'booknearbuy-origin';

function parse(raw: string): SavedOrigin | null {
  try {
    const parsed = savedOriginSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function useSavedOrigin(): [SavedOrigin | null, (next: SavedOrigin) => void] {
  const [raw, setRaw] = useLocalValue(STORAGE_KEY, '');
  return [raw ? parse(raw) : null, (next) => setRaw(JSON.stringify(next))];
}

/** The address of the places list for a saved point. */
export function placesHref(origin: SavedOrigin | null): string {
  if (!origin) return '/places';
  if (origin.pincode) return `/places?pin=${origin.pincode}`;
  return `/places?near=${origin.lat},${origin.lng}`;
}

/**
 * The same page with the saved point in its address (book pages, N6), keeping other parameters
 * such as the chosen edition. The server ranks offers from the point in the address.
 */
export function withOrigin(pathname: string, search: string, origin: SavedOrigin): string {
  const params = new URLSearchParams(search);
  params.delete('pin');
  params.delete('near');
  if (origin.pincode) params.set('pin', origin.pincode);
  else params.set('near', `${origin.lat},${origin.lng}`);
  return `${pathname}?${params}`;
}

export const DEFAULT_LABEL = DEFAULT_ORIGIN.label;

/** Looks a PIN code up through our own API (the web app proxies /api/v1). */
export async function findPincode(pincode: string): Promise<SavedOrigin | null> {
  const response = await fetch(`/api/v1/locations/pincode/${pincode}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`API answered ${response.status}`);
  const found = pincodeLocationSchema.parse(await response.json());
  const town = found.district && found.district !== found.place ? `, ${found.district}` : '';
  return { label: `${found.place}${town}`, lat: found.lat, lng: found.lng, pincode };
}

/** The device's position, rounded to about 100 m before it leaves this function. */
export function deviceOrigin(): Promise<SavedOrigin> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('This browser cannot share your location. Type a PIN code instead.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          label: 'your location',
          lat: roundCoordinate(position.coords.latitude),
          lng: roundCoordinate(position.coords.longitude),
        }),
      () => reject(new Error('Location permission was not given. Type a PIN code instead.')),
      { timeout: 10_000, maximumAge: 300_000, enableHighAccuracy: false },
    );
  });
}
