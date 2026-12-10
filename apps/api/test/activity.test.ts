import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  addDailyCounts,
  addPairCounts,
  apiEnvSchema,
  applyReview,
  createDatabase,
  createMemoryStorage,
  loadEnv,
  pairKey,
  runMigrations,
  upsertBook,
  workAlsoRead,
  workSimilar,
  type Database,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { ACTIVITY_STREAM, relatedBooksResponseSchema } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

const APP_URL = 'http://localhost:3000';

describe('anonymous activity: /api/v1/activity, /trending, /books/:slug/related', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let redis: Redis;
  let app: NestFastifyApplication;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    for (const [ref, title, ages] of [
      ['m', 'Matilda', [7, 11]],
      ['b', 'The BFG', [7, 11]],
      ['h', 'The Hunger Games', [12, 14]],
      ['c', 'Charlie and the Chocolate Factory', [8, 12]],
    ] as const) {
      const result = await upsertBook(database.db, {
        source: 'test',
        sourceRef: ref,
        title,
        authors: [],
        subjects: [],
        kind: 'fiction',
        age: { from: ages[0], to: ages[1], source: 'rule' },
        language: 'en',
        editions: [],
      });
      ids[ref] = result.workId;
    }
    const today = new Date().toISOString().slice(0, 10);
    await addDailyCounts(
      database.db,
      today,
      new Map([
        [ids.m ?? '', { views: 5, searchClicks: 0 }],
        [ids.h ?? '', { views: 9, searchClicks: 0 }],
      ]),
    );
    await addPairCounts(
      database.db,
      new Map([
        [pairKey(ids.m ?? '', ids.b ?? '').join('|'), 3],
        [pairKey(ids.m ?? '', ids.h ?? '').join('|'), 5],
      ]),
    );

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redisContainer.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      APP_URL,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage: createMemoryStorage() });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    redis = new Redis(redisContainer.getConnectionUrl());
  });

  afterAll(async () => {
    redis?.disconnect();
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  const send = (payload: object, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/activity',
      headers: { 'content-type': 'application/json', origin: APP_URL, ...headers },
      payload,
    });

  it('stores only the event itself: type, book and random visit id', async () => {
    const response = await send(
      { type: 'book-view', workId: ids.m, visit: randomUUID() },
      { cookie: 'bnb_session=someone' },
    );

    expect(response.statusCode).toBe(204);
    const entries = await redis.xrange(ACTIVITY_STREAM, '-', '+');
    expect(entries).toHaveLength(1);
    const fields = entries[0]?.[1] ?? [];
    expect(fields.filter((_, i) => i % 2 === 0)).toEqual(['type', 'workId', 'visit']);
    expect(fields.join(' ')).not.toContain('someone');
  });

  it('records nothing for browsers that send Global Privacy Control', async () => {
    const before = await redis.xlen(ACTIVITY_STREAM);
    const response = await send(
      { type: 'book-view', workId: ids.m, visit: randomUUID() },
      { 'sec-gpc': '1' },
    );
    expect(response.statusCode).toBe(204);
    expect(await redis.xlen(ACTIVITY_STREAM)).toBe(before);
  });

  it('refuses malformed events and events sent from other websites', async () => {
    expect((await send({ type: 'tracking', workId: ids.m, visit: 'x' })).statusCode).toBe(400);
    const crossSite = await send(
      { type: 'book-view', workId: ids.m, visit: randomUUID() },
      { origin: 'https://evil.example' },
    );
    expect(crossSite.statusCode).toBe(403);
  });

  it('lists the most opened books, and only those for an age when asked', async () => {
    const all = await app.inject({ method: 'GET', url: '/api/v1/trending' });
    expect(all.json().books.map((b: { title: string }) => b.title)).toEqual([
      'The Hunger Games',
      'Matilda',
    ]);
    const forEight = await app.inject({ method: 'GET', url: '/api/v1/trending?age=8' });
    expect(forEight.json().books.map((b: { title: string }) => b.title)).toEqual(['Matilda']);
  });

  it('suggests books opened together, never across very different ages', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/books/matilda-m/related' });

    expect(response.statusCode).toBe(200);
    // The Hunger Games was opened with Matilda more often, but it is for 12 to 14.
    expect(relatedBooksResponseSchema.parse(response.json()).books.map((b) => b.title)).toEqual([
      'The BFG',
    ]);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/books/nope-x/related' })).statusCode,
    ).toBe(404);
  });

  it('adds books public readers also read after our own, once each', async () => {
    // As the ML service would write them from goodbooks-10k.
    await database.db.insert(workAlsoRead).values([
      { workId: ids.m ?? '', otherId: ids.h ?? '', rank: 1, together: 40 },
      { workId: ids.m ?? '', otherId: ids.c ?? '', rank: 2, together: 30 },
      { workId: ids.m ?? '', otherId: ids.b ?? '', rank: 3, together: 20 },
    ]);
    const response = await app.inject({ method: 'GET', url: '/api/v1/books/matilda-m/related' });

    expect(response.statusCode).toBe(200);
    // Our own pair (The BFG) first and only once; The Hunger Games is still for other ages.
    expect(relatedBooksResponseSchema.parse(response.json()).books.map((b) => b.title)).toEqual([
      'The BFG',
      'Charlie and the Chocolate Factory',
    ]);
  });

  it('lists books like this one, without other ages or hidden books', async () => {
    // As the ML service would write them: The BFG first, then The Hunger Games.
    await database.db.insert(workSimilar).values([
      { workId: ids.m ?? '', similarId: ids.b ?? '', rank: 1, score: 0.9 },
      { workId: ids.m ?? '', similarId: ids.h ?? '', rank: 2, score: 0.8 },
    ]);
    const titles = async () => {
      const response = await app.inject({ method: 'GET', url: '/api/v1/books/matilda-m/similar' });
      if (response.statusCode !== 200) throw new Error(response.body);
      return relatedBooksResponseSchema.parse(response.json()).books.map((b) => b.title);
    };
    // The Hunger Games (12 to 14) does not overlap with Matilda's ages.
    expect(await titles()).toEqual(['The BFG']);

    const hide = { action: 'hide', reason: 'test' } as const;
    await applyReview(database.db, ids.b ?? '', hide, { kind: 'token' });
    expect(await titles()).toEqual([]);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/books/nope-x/similar' })).statusCode,
    ).toBe(404);
  });
});
