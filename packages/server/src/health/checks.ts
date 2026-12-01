import type { DependencyStatus } from '@booknearbuy/shared';
import type { Redis } from 'ioredis';
import type pg from 'pg';

const DEFAULT_TIMEOUT_MS = 1_500;

/** Resolves to "down" if the probe fails or takes too long. It never throws. */
export async function probe(
  check: () => Promise<unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<DependencyStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Health check timed out')), timeoutMs);
  });

  try {
    await Promise.race([check(), timeout]);
    return 'ok';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

export const checkDatabase = (pool: pg.Pool): Promise<DependencyStatus> =>
  probe(() => pool.query('select 1'));

export const checkRedis = (redis: Redis): Promise<DependencyStatus> => probe(() => redis.ping());
