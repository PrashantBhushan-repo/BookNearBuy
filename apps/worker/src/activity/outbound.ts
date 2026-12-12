import { readOutboundDay, recentDays, saveOutboundDays, type Database } from '@booknearbuy/server';
import type { Redis } from 'ioredis';

/**
 * Copies the last three days of "families sent to a place" totals from Redis into
 * outbound_daily (N7). Redis keeps each day's running total, so copying again only brings the
 * table up to date.
 */
export async function flushOutbound(
  redis: Redis,
  database: Database,
  now = new Date(),
): Promise<{ rows: number }> {
  const days = await Promise.all(recentDays(now).map((day) => readOutboundDay(redis, day)));
  return { rows: await saveOutboundDays(database.db, days.flat()) };
}
