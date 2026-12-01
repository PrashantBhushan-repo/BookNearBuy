import 'reflect-metadata';
import {
  apiEnvSchema,
  createDatabase,
  createMemoryStorage,
  loadEnv,
  runMigrations,
  upsertBook,
  type Database,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { searchResponseSchema } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';
import { searchCacheKey } from '../src/search/search.controller.js';

describe('GET /api/v1/search and /api/v1/openapi.json', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    for (const [ref, title, authors, popularity] of [
      ['m', 'Matilda', ['Roald Dahl'], 900],
      ['f', 'Fantastic Mr Fox', ['Roald Dahl'], 500],
      ['w', "Charlotte's Web", ['E. B. White'], 700],
    ] as const) {
      await upsertBook(database.db, {
        source: 'test',
        sourceRef: ref,
        title,
        authors: [...authors],
        subjects: ['Juvenile fiction'],
        kind: 'fiction',
        age: { from: 7, to: 11, source: 'rule' },
        language: 'en',
        sourcePopularity: popularity,
        editions: [{ sourceRef: ref, language: 'en' }],
      });
    }

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage: createMemoryStorage() });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await database?.close();
    await postgres?.stop();
  });

  const get = (url: string) => app.inject({ method: 'GET', url });

  it('finds books despite a typo, best match first', async () => {
    const response = await get('/api/v1/search?q=matilad');

    expect(response.statusCode).toBe(200);
    const body = searchResponseSchema.parse(response.json());
    expect(body.results[0]?.title).toBe('Matilda');
    expect(body).toMatchObject({ query: 'matilad', isbn: null, page: 1, pageSize: 20 });
  });

  it('answers a repeated search from Redis, for two minutes at most', async () => {
    const first = await get('/api/v1/search?q=dahl&age=8');
    const second = await get('/api/v1/search?q=%20DAHL%20&age=8');

    expect(first.headers['x-cache']).toBe('miss');
    expect(second.headers['x-cache']).toBe('hit');
    expect(second.json()).toEqual(first.json());

    const client = new Redis(redis.getConnectionUrl());
    const key = searchCacheKey({ q: 'dahl', age: 8, page: 1, pageSize: 20 });
    const ttl = await client.ttl(key);
    client.disconnect();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(120);
  });

  it('answers 400 and names the field for bad parameters', async () => {
    const response = await get('/api/v1/search?q=dahl&age=20&pageSize=500');

    expect(response.statusCode).toBe(400);
    const fields = (response.json().problems as { field: string }[]).map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(['age', 'pageSize']));
  });

  it('describes the public API in OpenAPI 3.1, without admin routes', async () => {
    const response = await get('/api/v1/openapi.json');

    expect(response.statusCode).toBe(200);
    const document = response.json();
    expect(document.openapi).toBe('3.1.0');
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/search', '/books', '/books/{slug}', '/editions/{isbn}']),
    );
    expect(Object.keys(document.paths).some((path) => path.startsWith('/admin'))).toBe(false);
    const names = (document.paths['/search'].get.parameters as { name: string }[]).map(
      (p) => p.name,
    );
    expect(names).toEqual(expect.arrayContaining(['q', 'age', 'kind', 'page']));
  });

  // Last, because it stops Redis.
  it('still answers from PostgreSQL when Redis is down', async () => {
    await redis.stop();

    const started = Date.now();
    const response = await get('/api/v1/search?q=charlotte');

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cache']).toBe('miss');
    expect(searchResponseSchema.parse(response.json()).results[0]?.title).toBe("Charlotte's Web");
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
