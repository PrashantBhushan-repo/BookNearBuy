import {
  readExperimentDay,
  recentDays,
  saveExperimentDays,
  type Database,
} from '@booknearbuy/server';
import type { Redis } from 'ioredis';

/**
 * Copies the experiment totals of the last three days from Redis into experiment_daily (R7).
 * Redis keeps each day's running total, so copying again only brings the table up to date.
 */
export async function flushExperiments(
  redis: Redis,
  database: Database,
  now = new Date(),
): Promise<{ rows: number }> {
  const days = await Promise.all(recentDays(now).map((day) => readExperimentDay(redis, day)));
  return { rows: await saveExperimentDays(database.db, days.flat()) };
}
