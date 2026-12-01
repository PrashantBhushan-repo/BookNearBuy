/** Every queue retries with backoff, and keeps failed jobs so they can be inspected. */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: { count: 100 },
  removeOnFail: false,
} as const;
