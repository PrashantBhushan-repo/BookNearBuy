import { originQuery, resolveOrigin, type Origin } from './places';
import type { FeedPoint } from './session';

/**
 * The family's point for a feed page (R8), from `?pin=` or `?near=` in the address. The saved
 * location lives in the browser; <OriginSync> puts it in the address so the server can use it.
 * Without one there is no point: we never pretend Sitabuldi is "near you".
 */
export async function feedLocation(params: {
  pin?: string | string[];
  near?: string | string[];
}): Promise<{ point?: FeedPoint; origin?: Origin; query: string }> {
  const first = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value);
  const { origin } = await resolveOrigin({ pin: first(params.pin), near: first(params.near) });
  if (origin.from === 'default') return { query: '' };
  return { point: { lat: origin.lat, lng: origin.lng }, origin, query: originQuery(origin) };
}

/** Adds the location part to a link, so moving between tabs keeps the same point. */
export function withQuery(href: string, query: string): string {
  if (!query) return href;
  return `${href}${href.includes('?') ? '&' : '?'}${query}`;
}
