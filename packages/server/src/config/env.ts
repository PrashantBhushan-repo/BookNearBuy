import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65_535);

/** Variables that every server process needs. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});
export type BaseEnv = z.infer<typeof baseEnvSchema>;

/** Object storage (SeaweedFS locally, S3 or GCS in production) for covers and raw records. */
export const storageEnvSchema = z.object({
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
});
export type StorageEnv = z.infer<typeof storageEnvSchema>;

/** Only for development and tests; the API refuses to start with it in production. */
export const DEV_WEBHOOK_SIGNING_KEY = 'local-dev-webhook-signing-key-not-secret';

export const apiEnvSchema = baseEnvSchema.extend({
  ...storageEnvSchema.shape,
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: port,
  /** Bearer token for /admin routes until real login arrives (F5). Long and random. */
  ADMIN_API_TOKEN: z.string().min(24, 'must be at least 24 characters'),
  /**
   * The website's address. Used in links inside emails, and to refuse sign-in requests sent from
   * other sites (requests carry an Origin header that must match).
   */
  APP_URL: z.url().default('http://localhost:3000'),
  /**
   * Other addresses the website may be opened at, comma-separated: locally 127.0.0.1 as well as
   * localhost, and the port the browser tests use. Leave empty in production.
   */
  TRUSTED_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url())),
  /**
   * Addresses of the proxies in front of the API whose X-Forwarded-For header is believed:
   * IPs or CIDR ranges, comma-separated. Locally the website's rewrites run on this machine
   * (loopback). In production, the website's and load balancer's private network. Any other
   * sender's X-Forwarded-For is ignored, so a visitor cannot pick their own address.
   */
  TRUSTED_PROXIES: z
    .string()
    .default('127.0.0.1,::1')
    .transform((value) =>
      value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(
        z
          .string()
          .regex(
            /^[0-9a-f.:]+(\/\d{1,3})?$/i,
            'must be an IP address or CIDR range, e.g. 10.0.0.0/8',
          ),
      ),
    ),
  /**
   * When set, GET /api/v1/metrics needs `Authorization: Bearer <METRICS_TOKEN>` (Prometheus sends
   * it). Leave empty locally, where only Prometheus on this machine can reach the API.
   */
  METRICS_TOKEN: z
    .string()
    .default('')
    .refine((value) => value === '' || value.length >= 24, 'must be empty or 24+ characters'),
  /**
   * Server key from which every place's webhook signing secret is derived (N4). Long and random;
   * changing it changes every partner's secret at once.
   */
  WEBHOOK_SIGNING_KEY: z
    .string()
    .min(32, 'must be at least 32 characters')
    .default(DEV_WEBHOOK_SIGNING_KEY),
});
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const workerEnvSchema = baseEnvSchema.extend({
  ...storageEnvSchema.shape,
  HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(100).default(30_000),
  /** Open Library asks heavy users to name their app (and a contact) in the User-Agent. */
  CATALOG_USER_AGENT: z.string().min(3).default("BookNearBuy/0.1 (children's book finder)"),
  OPEN_LIBRARY_URL: z.url().default('https://openlibrary.org'),
  OPEN_LIBRARY_COVERS_URL: z.url().default('https://covers.openlibrary.org'),
  /** Minimum gap between requests to Open Library, per worker process. */
  OPEN_LIBRARY_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(1_000),
  /** Outgoing mail. Locally this is Mailpit, which catches everything. */
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().min(3).default('BookNearBuy <hello@booknearbuy.local>'),
  /** The Python ML service; only workers call it, never a user request. */
  ML_URL: z.url().default('http://127.0.0.1:8000'),
  /** How often the recommendation lists in Redis are rebuilt, in minutes. */
  FEEDS_REBUILD_MINUTES: z.coerce.number().int().min(1).default(60),
  /** How often book embeddings and "more like this" lists are refreshed (R3). */
  CONTENT_REFRESH_HOURS: z.coerce.number().int().min(1).default(24),
});
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export class EnvValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates environment variables and reports every problem at once.
 * Values are never included in the message, so secrets cannot leak into logs.
 */
export function loadEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: Record<string, string | undefined> = process.env,
): z.output<Schema> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    return source[name] === undefined ? `${name} is missing` : `${name}: ${issue.message}`;
  });
  throw new EnvValidationError(problems);
}

/** Entry-point helper: print the problems and stop, instead of starting half-configured. */
export function loadEnvOrExit<Schema extends z.ZodType>(schema: Schema): z.output<Schema> {
  try {
    return loadEnv(schema);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    console.error(error.message);
    console.error('Compare your .env file with .env.example.');
    process.exit(1);
  }
}
