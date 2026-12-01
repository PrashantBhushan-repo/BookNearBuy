import 'reflect-metadata';
import { apiEnvSchema, loadEnv } from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { healthResponseSchema } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

describe('GET /api/v1/health', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await postgres?.stop();
  });

  const getHealth = () => app.inject({ method: 'GET', url: '/api/v1/health' });

  it('returns 200 when the database and Redis answer', async () => {
    const response = await getHealth();

    expect(response.statusCode).toBe(200);
    expect(healthResponseSchema.parse(response.json())).toMatchObject({
      status: 'ok',
      checks: { database: 'ok', redis: 'ok' },
    });
  });

  it('returns 503 and names the dependency that is down', async () => {
    await redis.stop();

    const response = await getHealth();

    expect(response.statusCode).toBe(503);
    expect(healthResponseSchema.parse(response.json())).toMatchObject({
      status: 'degraded',
      checks: { database: 'ok', redis: 'down' },
    });
  });
});
