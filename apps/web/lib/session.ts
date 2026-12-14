import 'server-only';
import {
  outboundReportSchema,
  type OutboundReport,
  childListResponseSchema,
  childShelvesResponseSchema,
  childSchema,
  experimentResultsResponseSchema,
  adminClaimSchema,
  offerListResponseSchema,
  stockImportListSchema,
  type StockImport,
  webhookSettingsSchema,
  syncListSchema,
  type Sync,
  type WebhookSettings,
  portalResponseSchema,
  type AdminClaim,
  type ClaimStatus,
  type OfferListResponse,
  type PortalResponse,
  homeFeedResponseSchema,
  meResponseSchema,
  reviewListResponseSchema,
  SESSION_COOKIE,
  type Account,
  type Child,
  type ChildShelvesResponse,
  type ExperimentResult,
  type HomeFeedResponse,
  type ReviewListResponse,
  type ReviewView,
} from '@booknearbuy/shared';
import { cookies, headers } from 'next/headers';
import { z } from 'zod';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3001';

/**
 * The parent signed in on this request, or null. The browser's session cookie is passed on to
 * the API, which is the only part that can read sessions. Never cached: it is per person.
 */
export async function getSignedInAccount(): Promise<Account | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const response = await fetch(`${API_URL}/api/v1/auth/me`, {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return null;
    return meResponseSchema.parse(await response.json()).account;
  } catch {
    return null;
  }
}

async function getWithSession<T>(path: string, parse: (data: unknown) => T): Promise<T | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const response = await fetch(`${API_URL}/api/v1/${path}`, {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return null;
    return parse(await response.json());
  } catch {
    return null;
  }
}

/** The signed-in parent's children, or null when not signed in or the API is away. */
export function getChildren(): Promise<Child[] | null> {
  return getWithSession('children', (data) => childListResponseSchema.parse(data).children);
}

/** One of the parent's own children, or null. */
export function getChild(id: string): Promise<Child | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return Promise.resolve(null);
  return getWithSession(`children/${id}`, (data) =>
    childSchema.parse((data as { child: unknown }).child),
  );
}

/** A point for a feed request (R8): already rounded; sent along, never kept. */
export interface FeedPoint {
  lat: number;
  lng: number;
}

const pointQuery = (point?: FeedPoint) =>
  point ? new URLSearchParams({ lat: String(point.lat), lng: String(point.lng) }) : null;

/** Shelves for one of the parent's children, from the precomputed recommendation lists. */
export function getChildShelves(
  id: string,
  point?: FeedPoint,
): Promise<ChildShelvesResponse | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return Promise.resolve(null);
  const query = pointQuery(point);
  return getWithSession(`recommendations/children/${id}${query ? `?${query}` : ''}`, (data) =>
    childShelvesResponseSchema.parse(data),
  );
}

/** A page of the book review tool, for a signed-in editor; null otherwise. */
export function getReviewList(query: {
  view: ReviewView;
  q?: string;
  page: number;
}): Promise<ReviewListResponse | null> {
  const params = new URLSearchParams({ view: query.view, page: String(query.page) });
  if (query.q) params.set('q', query.q);
  return getWithSession(`admin/review/books?${params}`, (data) =>
    reviewListResponseSchema.parse(data),
  );
}

/** Every experiment's totals and tests (R7), for a signed-in editor; null otherwise. */
export function getExperimentResults(): Promise<ExperimentResult[] | null> {
  return getWithSession(
    'admin/experiments',
    (data) => experimentResultsResponseSchema.parse(data).experiments,
  );
}

/**
 * The home page's shelves (R6): a signed-in parent's child, or an age for everyone else. The
 * session cookie is passed on when there is one. Null when the API is away; a child id that is
 * not the parent's also gives null, and the page falls back to the default age.
 */
export async function getHomeFeed(query: {
  age?: number;
  child?: string;
  point?: FeedPoint;
}): Promise<HomeFeedResponse | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const params = new URLSearchParams();
  if (query.age !== undefined) params.set('age', String(query.age));
  if (query.child) params.set('child', query.child);
  if (query.point) {
    params.set('lat', String(query.point.lat));
    params.set('lng', String(query.point.lng));
  }
  // Global Privacy Control travels on to the API, which then leaves the page out of experiments.
  const sent: Record<string, string> = {};
  if ((await headers()).get('sec-gpc') === '1') sent['sec-gpc'] = '1';
  if (token) sent.cookie = `${SESSION_COOKIE}=${token}`;
  try {
    const response = await fetch(`${API_URL}/api/v1/recommendations/home?${params}`, {
      headers: sent,
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return null;
    return homeFeedResponseSchema.parse(await response.json());
  } catch {
    return null;
  }
}

/** The places a signed-in account manages and its claims (N2); null when not signed in. */
export function getPortal(): Promise<PortalResponse | null> {
  return getWithSession('portal', (data) => portalResponseSchema.parse(data));
}

/** One managed place's offers; null when the account does not manage it. */
export function getPlaceOffers(
  providerId: string,
  query: { q?: string; page: number },
): Promise<OfferListResponse | null> {
  if (!/^[0-9a-f-]{36}$/.test(providerId)) return Promise.resolve(null);
  const params = new URLSearchParams({ page: String(query.page) });
  if (query.q) params.set('q', query.q);
  return getWithSession(`portal/places/${providerId}/offers?${params}`, (data) =>
    offerListResponseSchema.parse(data),
  );
}

/** A managed place's latest stock file uploads (N3); null when not its manager. */
export function getStockImports(providerId: string): Promise<StockImport[] | null> {
  if (!/^[0-9a-f-]{36}$/.test(providerId)) return Promise.resolve(null);
  return getWithSession(
    `portal/places/${providerId}/imports`,
    (data) => stockImportListSchema.parse(data).imports,
  );
}

/** A managed place's webhook address, secret and latest messages (N4). */
export function getWebhookSettings(providerId: string): Promise<WebhookSettings | null> {
  if (!/^[0-9a-f-]{36}$/.test(providerId)) return Promise.resolve(null);
  return getWithSession(`portal/places/${providerId}/webhook`, (data) =>
    webhookSettingsSchema.parse(data),
  );
}

/** Families we sent to a managed place in the last 30 days (N7); null when not its manager. */
export function getPlaceVisits(providerId: string): Promise<OutboundReport | null> {
  if (!/^[0-9a-f-]{36}$/.test(providerId)) return Promise.resolve(null);
  return getWithSession(`portal/places/${providerId}/visits`, (data) =>
    outboundReportSchema.parse(data),
  );
}

/** Partner feeds the worker reads on a schedule (N5); editors only. */
export function getSyncs(): Promise<Sync[] | null> {
  return getWithSession('admin/syncs', (data) => syncListSchema.parse(data).syncs);
}

const placeMatchSchema = z.object({
  places: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      name: z.string(),
      kind: z.string(),
      area: z.string().nullable(),
      city: z.string().nullable(),
    }),
  ),
});
export type PlaceMatch = z.infer<typeof placeMatchSchema>['places'][number];

/** Places by name, to claim one. */
export function findPlacesToClaim(q: string, pincode?: string): Promise<PlaceMatch[] | null> {
  const params = new URLSearchParams({ q });
  if (pincode) params.set('pincode', pincode);
  return getWithSession(`portal/places?${params}`, (data) => placeMatchSchema.parse(data).places);
}

/** Claims for editors to decide; null for anyone else. */
export function getClaims(status: ClaimStatus): Promise<AdminClaim[] | null> {
  return getWithSession(
    `admin/claims?status=${status}`,
    (data) => z.object({ claims: z.array(adminClaimSchema) }).parse(data).claims,
  );
}
