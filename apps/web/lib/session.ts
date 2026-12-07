import 'server-only';
import { meResponseSchema, SESSION_COOKIE, type Account } from '@booknearbuy/shared';
import { cookies } from 'next/headers';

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
