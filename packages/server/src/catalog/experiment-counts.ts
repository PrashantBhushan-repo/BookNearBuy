import { experimentCountsKey } from '@booknearbuy/shared';
import { asc, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Redis } from 'ioredis';
import * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

/** One day's totals for one variant of one experiment. */
export interface ExperimentDay {
  day: string;
  experiment: string;
  variant: string;
  impressions: number;
  clicks: number;
}

/** The days whose counts may still be in Redis: today and the two before (UTC). */
export function recentDays(now = new Date(), count = 3): string[] {
  return Array.from({ length: count }, (_, i) =>
    new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10),
  );
}

/** How long a day's hash stays in Redis: long enough for the worker to copy it many times. */
export const EXPERIMENT_COUNTS_TTL_SECONDS = 3 * 86_400;

/**
 * Adds one to a total, e.g. impressions of variant "r5" of "popular-ranker" today. The hash
 * field is "<experiment>|<variant>|<impressions or clicks>"; the hash holds only totals.
 */
export async function countExperiment(
  redis: Redis,
  entries: { experiment: string; variant: string; what: 'impressions' | 'clicks' }[],
  now = new Date(),
): Promise<void> {
  if (entries.length === 0) return;
  const key = experimentCountsKey(now.toISOString().slice(0, 10));
  const pipeline = redis.pipeline();
  for (const e of entries) pipeline.hincrby(key, `${e.experiment}|${e.variant}|${e.what}`, 1);
  pipeline.expire(key, EXPERIMENT_COUNTS_TTL_SECONDS);
  await pipeline.exec();
}

/** A day's totals from Redis, one row per experiment and variant. */
export async function readExperimentDay(redis: Redis, day: string): Promise<ExperimentDay[]> {
  return parseExperimentHash(day, await redis.hgetall(experimentCountsKey(day)));
}

export function parseExperimentHash(day: string, hash: Record<string, string>): ExperimentDay[] {
  const rows = new Map<string, ExperimentDay>();
  for (const [field, value] of Object.entries(hash)) {
    const [experiment, variant, what] = field.split('|');
    if (!experiment || !variant || (what !== 'impressions' && what !== 'clicks')) continue;
    const id = `${experiment}|${variant}`;
    const row = rows.get(id) ?? { day, experiment, variant, impressions: 0, clicks: 0 };
    row[what] = Number.parseInt(value, 10) || 0;
    rows.set(id, row);
  }
  return [...rows.values()];
}

/**
 * Saves a day's totals. Redis holds the running total for the day, so saving it again is safe
 * (the same numbers twice change nothing). GREATEST keeps a count from going down if Redis was
 * emptied during the day.
 */
export async function saveExperimentDays(db: Db, rows: ExperimentDay[]): Promise<number> {
  if (rows.length === 0) return 0;
  const t = schema.experimentDaily;
  await db
    .insert(t)
    .values(rows)
    .onConflictDoUpdate({
      target: [t.day, t.experiment, t.variant],
      set: {
        impressions: sql`greatest(${t.impressions}, excluded.impressions)`,
        clicks: sql`greatest(${t.clicks}, excluded.clicks)`,
      },
    });
  return rows.length;
}

/** Every saved day, oldest first, then by experiment and variant. */
export async function savedExperimentDays(db: Db): Promise<ExperimentDay[]> {
  const t = schema.experimentDaily;
  return db
    .select({
      day: t.day,
      experiment: t.experiment,
      variant: t.variant,
      impressions: t.impressions,
      clicks: t.clicks,
    })
    .from(t)
    .orderBy(asc(t.day), asc(t.experiment), asc(t.variant));
}
