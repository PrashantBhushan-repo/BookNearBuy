import 'reflect-metadata';
import {
  apiEnvSchema,
  createAccount,
  createChild,
  createDatabase,
  createMemoryStorage,
  createSession,
  loadEnv,
  markEmailVerified,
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
import {
  childShelvesResponseSchema,
  experimentCountsKey,
  experimentResultsResponseSchema,
  homeFeedResponseSchema,
  SESSION_COOKIE,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';
import { profileKey } from '../src/recommendations/profile-key.js';

describe('recommendations from precomputed lists: /api/v1/recommendations', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let redis: Redis;
  let app: NestFastifyApplication;
  const ids: Record<string, string> = {};
  let session = '';
  let childId = '';
  let otherSession = '';

  const book = async (ref: string, title: string, language = 'en') => {
    const result = await upsertBook(database.db, {
      source: 'test',
      sourceRef: ref,
      title,
      authors: [`Author ${ref}`],
      subjects: [],
      kind: 'fiction',
      age: { from: 7, to: 11, source: 'rule' },
      language,
      editions: [{ sourceRef: ref, language }],
    });
    ids[ref] = result.workId;
  };

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    for (const [ref, title] of [
      ['p1', 'Popular One'],
      ['p2', 'Popular Two'],
      ['p3', 'Popular Three'],
      ['p4', 'Popular Four'],
      ['a1', 'Animal One'],
      ['a2', 'Animal Two'],
      ['a3', 'Animal Three'],
      ['a4', 'Animal Four'],
    ] as const) {
      await book(ref, title);
    }
    await book('h1', 'Hindi One', 'hi');
    await book('h2', 'Hindi Two', 'hi');
    await book('h3', 'Hindi Three', 'hi');

    redis = new Redis(redisContainer.getConnectionUrl());
    const list = (refs: string[]) => refs.map((r) => ids[r] ?? '');
    await redis.set('rec:current', 'b1');
    await redis.hset('rec:b1:meta', 'built_at', '2026-12-07T10:00:00Z');
    // Popular for age 8 also contains a Hindi book and one animal book (shown once only).
    await redis.rpush('rec:b1:popular:8', ...list(['p1', 'h1', 'p2', 'a1', 'p3', 'p4']));
    // The R7 experiment's treatment list: the same books, so every shelf test holds either way.
    await redis.rpush('rec:b1:popular-r5:8', ...list(['p1', 'h1', 'p2', 'a1', 'p3', 'p4']));
    await redis.rpush('rec:b1:interest:animals:8', ...list(['a1', 'a2', 'a3', 'a4']));
    await redis.rpush('rec:b1:lang:hi:8', ...list(['h1', 'h2', 'h3']));

    const parent = await createAccount(database.db, {
      email: 'p@example.com',
      passwordHash: 'x',
      termsVersion: 't',
    });
    const other = await createAccount(database.db, {
      email: 'o@example.com',
      passwordHash: 'x',
      termsVersion: 't',
    });
    if (!parent || !other) throw new Error('accounts');
    await markEmailVerified(database.db, parent.id);
    session = (await createSession(database.db, parent.id)).token;
    otherSession = (await createSession(database.db, other.id)).token;
    const child = await createChild(database.db, parent.id, {
      nickname: 'Asha',
      birthYear: new Date().getFullYear() - 8,
      schoolClass: null,
      schoolBoard: null,
      readingLevel: null,
      languages: ['en'],
      interests: ['animals'],
    });
    childId = child.id;

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redisContainer.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage: createMemoryStorage() });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    // On a cold CI runner the app's Redis connections (its own and one per queue) may still be
    // opening, and a read past 300 ms falls back to the catalogue by design. Wait until the
    // lists are served, so the tests below check the lists and not a slow start.
    for (let i = 0; i < 40; i++) {
      const warm = await app.inject({
        method: 'GET',
        url: '/api/v1/recommendations/popular?age=8',
      });
      if (warm.json().builtAt) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });

  afterAll(async () => {
    redis?.disconnect();
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  const get = (url: string, cookie?: string) =>
    app.inject({
      method: 'GET',
      url: `/api/v1/${url}`,
      headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
    });

  it('serves the precomputed popular list for an age, in order', async () => {
    const response = await get('recommendations/popular?age=8&limit=3');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      builtAt: '2026-12-07T10:00:00Z',
      books: [{ title: 'Popular One' }, { title: 'Hindi One' }, { title: 'Popular Two' }],
    });
  });

  it('builds a child’s shelves from the declared profile, each book once', async () => {
    const response = await get(`recommendations/children/${childId}`, session);

    expect(response.statusCode).toBe(200);
    const { shelves } = childShelvesResponseSchema.parse(response.json());
    expect(shelves.map((s) => s.title)).toEqual(['Popular for age 8', 'Animals and nature']);
    // English only: the Hindi book is left out of the popular shelf.
    expect(shelves[0]?.books.map((b) => b.title)).toEqual([
      'Popular One',
      'Popular Two',
      'Animal One',
      'Popular Three',
      'Popular Four',
    ]);
    // Animal One is already on the first shelf, so it is not repeated.
    expect(shelves[1]?.books.map((b) => b.title)).toEqual([
      'Animal Two',
      'Animal Three',
      'Animal Four',
    ]);
  });

  it('computes the same profile key as the ML service', () => {
    // services/ml/tests/test_r5.py pins the same value.
    const key = profileKey({
      age: { from: 8, to: 9 },
      languages: ['hi', 'en'],
      interests: ['space', 'animals'],
    });
    expect(key).toBe('profile:05a2bb1f8e7a4fb4');
  });

  it('puts the list picked for this profile first, then the other shelves', async () => {
    const key = profileKey({
      age: { from: 7, to: 8 }, // Asha, born eight years ago
      languages: ['en'],
      interests: ['animals'],
    });
    await redis.rpush(`rec:b1:${key}`, ...['a2', 'p3', 'a3'].map((r) => ids[r] ?? ''));
    const response = await get(`recommendations/children/${childId}`, session);

    const { shelves } = childShelvesResponseSchema.parse(response.json());
    expect(shelves[0]).toMatchObject({ key: 'picked', title: 'Picked for Asha' });
    expect(shelves[0]?.books.map((b) => b.title)).toEqual([
      'Animal Two',
      'Popular Three',
      'Animal Three',
    ]);
    // Shown once: the popular shelf no longer repeats Popular Three.
    expect(shelves[1]?.books.map((b) => b.title)).not.toContain('Popular Three');
  });

  it('gives visitors shelves for an age, in one request, with timings', async () => {
    const response = await get('recommendations/home');

    expect(response.statusCode).toBe(200);
    expect(response.headers['server-timing']).toMatch(/^redis;dur=[\d.]+, db;dur=[\d.]+$/);
    const feed = homeFeedResponseSchema.parse(response.json());
    expect(feed.children).toEqual([]);
    expect(feed.selected).toEqual({ kind: 'age', age: 8 });
    expect(feed.builtAt).toBe('2026-12-07T10:00:00Z');
    // Every language for visitors; the animal book on the first shelf is not repeated.
    expect(feed.shelves.map((s) => s.title)).toEqual(['Popular for age 8', 'Animals and nature']);
    expect(feed.shelves[0]?.books.map((b) => b.title)).toContain('Hindi One');
    expect((await get('recommendations/home?age=3')).statusCode).toBe(400);
  });

  it('opens a parent’s home page on their child, and lets them browse an age', async () => {
    const mine = homeFeedResponseSchema.parse((await get('recommendations/home', session)).json());
    expect(mine.children).toEqual([{ id: childId, nickname: 'Asha' }]);
    expect(mine.selected).toMatchObject({ kind: 'child', childId, nickname: 'Asha', age: 8 });
    expect(mine.shelves[0]?.title).toBe('Picked for Asha');

    const browsing = homeFeedResponseSchema.parse(
      (await get('recommendations/home?age=8', session)).json(),
    );
    expect(browsing.selected).toEqual({ kind: 'age', age: 8 });
    expect(browsing.children).toHaveLength(1); // still offered, to switch back
  });

  it('never shows another family’s child on the home page', async () => {
    const response = await get(`recommendations/home?child=${childId}`, otherSession);
    expect(response.statusCode).toBe(404);
  });

  it('shows a child only to their own parent', async () => {
    expect((await get(`recommendations/children/${childId}`)).statusCode).toBe(401);
    expect((await get(`recommendations/children/${childId}`, otherSession)).statusCode).toBe(404);
  });

  describe('the popular-ranker experiment (R7)', () => {
    const today = () => new Date().toISOString().slice(0, 10);
    const impressions = async () => {
      const hash = await redis.hgetall(experimentCountsKey(today()));
      return {
        r2: Number(hash['popular-ranker|r2|impressions'] ?? 0),
        r5: Number(hash['popular-ranker|r5|impressions'] ?? 0),
        clicks: Number(hash['popular-ranker|r5|clicks'] ?? 0),
      };
    };

    it('shows each page one variant at random and counts only totals', async () => {
      await redis.del(experimentCountsKey(today()));
      const seen = { r2: 0, r5: 0 };
      for (let i = 0; i < 40; i++) {
        const feed = homeFeedResponseSchema.parse((await get('recommendations/home')).json());
        const popular = feed.shelves.find((s) => s.key === 'popular');
        expect(popular?.experiment?.name).toBe('popular-ranker');
        seen[popular?.experiment?.variant as 'r2' | 'r5'] += 1;
        // Only the popular shelf is in the experiment.
        expect(feed.shelves.filter((s) => s.experiment)).toHaveLength(1);
      }
      expect(seen.r2).toBeGreaterThan(0);
      expect(seen.r5).toBeGreaterThan(0);
      expect(await impressions()).toMatchObject(seen);
      // The hash holds totals only: nothing about a visitor, page or book.
      const fields = Object.keys(await redis.hgetall(experimentCountsKey(today())));
      expect(fields.every((f) => /^popular-ranker\|r[25]\|(impressions|clicks)$/.test(f))).toBe(
        true,
      );
    });

    it('leaves out and does not count browsers that send Global Privacy Control', async () => {
      const before = await impressions();
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/recommendations/home',
        headers: { 'sec-gpc': '1' },
      });
      const feed = homeFeedResponseSchema.parse(response.json());
      expect(feed.shelves[0]?.key).toBe('popular');
      expect(feed.shelves.some((s) => s.experiment)).toBe(false);
      expect(await impressions()).toEqual(before);
    });

    it('counts a click with only the experiment and variant, from our own site', async () => {
      const click = (payload: object, headers: Record<string, string> = {}) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/experiments/clicks',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:3000',
            ...headers,
          },
          payload,
        });
      const before = (await impressions()).clicks;
      expect((await click({ name: 'popular-ranker', variant: 'r5' })).statusCode).toBe(204);
      expect(
        (await click({ name: 'popular-ranker', variant: 'r5' }, { 'sec-gpc': '1' })).statusCode,
      ).toBe(204);
      expect((await click({ name: 'popular-ranker', variant: 'r9' })).statusCode).toBe(400);
      expect((await click({ name: 'other', variant: 'r5' })).statusCode).toBe(400);
      expect(
        (await click({ name: 'popular-ranker', variant: 'r5' }, { origin: 'https://evil.example' }))
          .statusCode,
      ).toBe(403);
      expect((await impressions()).clicks).toBe(before + 1);
    });

    it('reports each variant with its interval and tests, to admins only', async () => {
      expect((await get('admin/experiments')).statusCode).toBe(401);
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/experiments',
        headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
      });
      expect(response.statusCode).toBe(200);
      const [result] = experimentResultsResponseSchema.parse(response.json()).experiments;
      const counted = await impressions();
      expect(result?.name).toBe('popular-ranker');
      expect(result?.variants.map((v) => [v.variant, v.impressions])).toEqual([
        ['r2', counted.r2],
        ['r5', counted.r5],
      ]);
      expect(result?.variants[1]?.clicks).toBe(1);
      expect(result?.pValue).not.toBeNull();
      expect(result?.splitPValue).not.toBeNull();
    });
  });

  it('gives Prometheus timings by route, the lists’ age and queue depths', async () => {
    await get('recommendations/home');
    const response = await get('metrics');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    const text = response.body;
    expect(text).toMatch(
      /booknearbuy_http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/recommendations\/home",status="200"\} \d+/,
    );
    expect(text).toMatch(/booknearbuy_feed_store_duration_seconds_count\{store="redis"\} \d+/);
    expect(text).toMatch(/booknearbuy_recommendation_lists_age_seconds \d/);
    expect(text).toContain('booknearbuy_queue_jobs{queue="activity",state="failed"} 0');
    // Route templates only: a child id or a book never becomes a label.
    await get(`recommendations/children/${childId}`, session);
    expect((await get('metrics')).body).toContain('route="/api/v1/recommendations/children/:id"');
    expect((await get('metrics')).body).not.toContain(childId);
  });

  it('falls back to the catalogue when the lists are not built yet', async () => {
    await redis.del('rec:current');
    const response = await get('recommendations/popular?age=8&limit=5');
    expect(response.statusCode).toBe(200);
    expect(response.json().builtAt).toBeNull();
    expect(response.json().books.length).toBeGreaterThan(0);
  });
});
