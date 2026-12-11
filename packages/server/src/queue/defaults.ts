/** Every queue retries with backoff, and keeps failed jobs so they can be inspected. */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: { count: 100 },
  removeOnFail: false,
} as const;

/**
 * Catalogue jobs call Open Library, which may ask us to slow down (HTTP 429) or be briefly
 * down. More attempts and a longer, growing wait (30 s, 1 min, 2 min, 4 min) ride that out.
 * Used by every process that adds catalogue jobs, because options travel with the job.
 */
export const CATALOG_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 5,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: { count: 1_000 },
} as const;

/**
 * Partner messages: a few quick retries (1 s, 2 s, 4 s, 8 s). A message that still fails stays
 * in the failed list and in the portal as "failed"; the partner's own retries do not help,
 * because a repeated event id is ignored.
 */
export const WEBHOOK_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 5,
  removeOnComplete: { count: 1_000 },
} as const;
