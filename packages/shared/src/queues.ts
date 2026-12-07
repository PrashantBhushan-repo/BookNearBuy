import { z } from 'zod';

/** Queue for internal housekeeping jobs. Feature queues are added in later stages. */
export const SYSTEM_QUEUE = 'system';
export const HEARTBEAT_JOB = 'heartbeat';

export const heartbeatJobSchema = z.object({
  source: z.literal('scheduler'),
});
export type HeartbeatJob = z.infer<typeof heartbeatJobSchema>;

/** Batch jobs the ML service runs. The worker only triggers them; no user request waits on them. */
export const ML_QUEUE = 'ml';
export const POPULARITY_JOB = 'popularity';
