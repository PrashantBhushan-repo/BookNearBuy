import { z } from 'zod';

export const dependencyStatusSchema = z.enum(['ok', 'down']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

/** Response of `GET /api/v1/health`. The API produces it and the web app validates it. */
export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: dependencyStatusSchema,
    redis: dependencyStatusSchema,
  }),
  checkedAt: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
