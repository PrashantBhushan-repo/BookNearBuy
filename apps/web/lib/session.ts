import 'server-only';
import {
  childListResponseSchema,
  childShelvesResponseSchema,
  childSchema,
  experimentResultsResponseSchema,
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

/** Shelves for one of the parent's children, from the precomputed recommendation lists. */
export function getChildShelves(id: string): Promise<ChildShelvesResponse | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return Promise.resolve(null);
  return getWithSession(`recommendations/children/${id}`, (data) =>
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
}): Promise<HomeFeedResponse | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const params = new URLSearchParams();
  if (query.age !== undefined) params.set('age', String(query.age));
  if (query.child) params.set('child', query.child);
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
