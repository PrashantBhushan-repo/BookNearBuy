import { healthResponseSchema, type DependencyStatus } from '@booknearbuy/shared';

export type Status = DependencyStatus | 'unknown';

export interface ServiceStatus {
  api: Status;
  database: Status;
  redis: Status;
}

/** When the API cannot be reached, nothing is known about the services behind it. */
const API_UNREACHABLE: ServiceStatus = { api: 'down', database: 'unknown', redis: 'unknown' };

export async function fetchServiceStatus(
  apiUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<ServiceStatus> {
  try {
    const response = await fetcher(new URL('/api/v1/health', apiUrl), {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    // A 503 still carries the health body, so the body is read whatever the status code.
    const health = healthResponseSchema.parse(await response.json());
    return { api: 'ok', ...health.checks };
  } catch {
    return API_UNREACHABLE;
  }
}
