import { z } from 'zod';

/**
 * Sending a family to the place they picked (N7). The book page links to our own `/r/:offerId`;
 * the API counts the click as an anonymous daily total and answers with a redirect to where
 * this rule says. The rule is pure, so it is tested without a server.
 */
export const OUTBOUND_ACTIONS = ['directions', 'website'] as const;
export type OutboundAction = (typeof OUTBOUND_ACTIONS)[number];

export const outboundQuerySchema = z.object({ to: z.enum(OUTBOUND_ACTIONS).optional() });

/** The Redis hash of one UTC day's totals; field "<providerId>|<editionId>|<action>". */
export const outboundCountsKey = (day: string) => `outbound:v1:${day}`;

/** The worker job that copies the day totals from Redis into `outbound_daily`. */
export const FLUSH_OUTBOUND_JOB = 'flush-outbound';

/** The address on our own site that counts a click and redirects. */
export function outboundPath(offerId: string, action?: OutboundAction): string {
  return action ? `/r/${offerId}?to=${action}` : `/r/${offerId}`;
}

/** Where a family lands when the offer they clicked is no longer listed. */
export function offerGonePath(workSlug?: string): string {
  return workSlug ? `/offer-gone?book=${encodeURIComponent(workSlug)}` : '/offer-gone';
}

/**
 * Directions on openstreetmap.org with only the destination filled in: the family's own point
 * never goes to another site in a link we build. The family's device fills in the start.
 */
export function directionsUrl(place: { lat: number; lng: number }): string {
  return `https://www.openstreetmap.org/directions?route=%3B${place.lat}%2C${place.lng}`;
}

const hostOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};

/**
 * True when `url` is on the place's own site: the same host (ignoring "www."), or a
 * subdomain of it (shop.example.in under example.in). A listing cannot send families to an
 * unrelated site, which matters on a site children use.
 */
export function isSameSite(url: string, website: string): boolean {
  const target = hostOf(url);
  const home = hostOf(website);
  if (!target || !home) return false;
  return target === home || target.endsWith(`.${home}`);
}

export interface OutboundTarget {
  offerUrl: string | null;
  provider: {
    slug: string;
    website: string | null;
    lat: number | null;
    lng: number | null;
  };
}

/** What a button on an offer does when nothing is asked: a place with a point gets directions. */
export function defaultAction(target: OutboundTarget): OutboundAction {
  const { lat, lng } = target.provider;
  return lat !== null && lng !== null ? 'directions' : 'website';
}

export type DestinationKind = 'directions' | 'offer-page' | 'website' | 'place-page';

/**
 * Where to send the family. Directions need the place's point; without one (or for "website")
 * the order is: the book's own page on the place's site, the place's website, our place page.
 * Every answer is an absolute https/http URL or a path on our own site.
 */
export function outboundDestination(
  target: OutboundTarget,
  action: OutboundAction = defaultAction(target),
): { href: string; kind: DestinationKind } {
  const { provider, offerUrl } = target;
  if (action === 'directions' && provider.lat !== null && provider.lng !== null) {
    return { href: directionsUrl({ lat: provider.lat, lng: provider.lng }), kind: 'directions' };
  }
  const website = provider.website && hostOf(provider.website) ? provider.website : null;
  if (offerUrl && website && isSameSite(offerUrl, website)) {
    return { href: offerUrl, kind: 'offer-page' };
  }
  if (website) return { href: website, kind: 'website' };
  return { href: `/places/${encodeURIComponent(provider.slug)}`, kind: 'place-page' };
}

/** What a place's manager sees in the portal: families we sent their way. */
export const OUTBOUND_REPORT_DAYS = 30;

export const outboundReportSchema = z.object({
  days: z.number().int(),
  directions: z.number().int(),
  website: z.number().int(),
  /** The books families asked about most, most first (at most 5). */
  books: z.array(
    z.object({
      title: z.string(),
      workSlug: z.string(),
      isbn13: z.string().nullable(),
      clicks: z.number().int(),
    }),
  ),
  /** How often the worker copies the totals: today's count can be this far behind. */
  updatedEveryMinutes: z.number().int(),
});
export type OutboundReport = z.infer<typeof outboundReportSchema>;
