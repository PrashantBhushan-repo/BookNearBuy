import 'reflect-metadata';
import {
  apiEnvSchema,
  createDatabase,
  createMemoryStorage,
  editionIdByIsbn,
  loadEnv,
  runMigrations,
  upsertBook,
  upsertOffers,
  upsertProviders,
  type Database,
  type ResolvedOffer,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { homeFeedResponseSchema, type HomeFeedResponse } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

// Sitabuldi, Nagpur; 0.009 degrees of latitude is about 1 km.
const HOME = { lat: 21.146, lng: 79.083 };
const FAR = { lat: 21.416, lng: 79.083 }; // about 30 km north

const BOOKS = [
  ['Matilda', '9780141365466'],
  ['The BFG', '9780141365428'],
  ['Charlotte’s Web', '9780064400558'],
  ['The Wind in the Willows', '9780141321134'],
  ['Stuart Little', '9780064400565'],
  ['The Stale One', '9780140328721'],
  ['The Sold Out One', '9780140328738'],
] as const;

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

describe('home feed with a point (R8)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    const { db } = database;

    const editions: Record<string, string> = {};
    for (const [title, isbn] of BOOKS) {
      await upsertBook(db, {
        source: 'test',
        sourceRef: isbn,
        title,
        authors: [`Author of ${title}`],
        subjects: ['Juvenile fiction'],
        kind: 'fiction',
        age: { from: 7, to: 11, source: 'rule' },
        language: 'en',
        sourcePopularity: 100,
        editions: [{ sourceRef: isbn, isbn13: isbn, language: 'en' }],
      });
      editions[title] = must(await editionIdByIsbn(db, isbn), title);
    }

    const base = {
      source: 'osm',
      address: null,
      area: null,
      city: 'Nagpur',
      state: 'Maharashtra',
      pincode: null,
      phone: null,
      website: null,
      openingHours: null,
      sourceUpdatedAt: null,
    };
    await upsertProviders(
      db,
      [
        {
          ...base,
          kind: 'library',
          sourceRef: 'n/lib',
          name: 'Lamplight Library',
          lat: HOME.lat + 0.009,
          lng: HOME.lng,
        },
        { ...base, kind: 'bookstore', sourceRef: 'n/far', name: 'Far Books', ...FAR },
      ],
      new Date(),
    );
    const ids = Object.fromEntries(
      (
        await database.pool.query<{ id: string; name: string }>('select id, name from providers')
      ).rows.map((r) => [r.name, r.id]),
    );
    const offer = (title: string, extra: Partial<ResolvedOffer>): ResolvedOffer => ({
      editionId: must(editions[title], title),
      type: 'borrow',
      pricePaise: 0,
      depositPaise: null,
      rentalDays: null,
      condition: null,
      copies: 1,
      inStock: true,
      note: null,
      url: null,
      ...extra,
    });
    const now = new Date();
    const library = must(ids['Lamplight Library']);
    await upsertOffers(
      db,
      library,
      ['Matilda', 'The BFG', 'Charlotte’s Web', 'The Wind in the Willows'].map((t) => offer(t, {})),
      'portal',
      now,
    );
    // Sold out: in the database, but not on the shelf.
    await upsertOffers(db, library, [offer('The Sold Out One', { inStock: false })], 'portal', now);
    // Confirmed 10 days ago by a webhook, whose limit is 48 hours: stale, so never "nearby".
    await upsertOffers(
      db,
      library,
      [offer('The Stale One', {})],
      'webhook',
      new Date(now.getTime() - 10 * 86_400_000),
    );
    await upsertOffers(
      db,
      must(ids['Far Books']),
      [offer('Stuart Little', { type: 'new', pricePaise: 29_900, copies: 2 })],
      'csv',
      now,
    );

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
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  async function home(
    query: string,
  ): Promise<{ status: number; body: HomeFeedResponse; cache?: string }> {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/recommendations/home?${query}`,
    });
    return {
      status: response.statusCode,
      body:
        response.statusCode === 200
          ? homeFeedResponseSchema.parse(response.json())
          : response.json(),
      cache: response.headers['cache-control'] as string | undefined,
    };
  }

  const titles = (feed: HomeFeedResponse, key: string) =>
    feed.shelves.find((shelf) => shelf.key === key)?.books.map((book) => book.title);

  it('adds what nearby shops and libraries have, with where and how much', async () => {
    const { status, body, cache } = await home(`age=8&lat=${HOME.lat}&lng=${HOME.lng}`);

    expect(status).toBe(200);
    expect(cache).toBe('private, no-store');
    const nearby = body.shelves.find((shelf) => shelf.key === 'near:any');
    expect(nearby?.books.map((b) => b.title).sort()).toEqual(
      ['Charlotte’s Web', 'Matilda', 'The BFG', 'The Wind in the Willows'].sort(),
    );
    expect(Object.values(nearby?.notes ?? {})).toEqual(
      Array.from({ length: 4 }, () => 'Borrow free · 1.0 km'),
    );
    expect(body.nearby).toEqual({ radiusKm: 5, books: 4 });
  });

  it('never counts stale, sold-out or far-away stock', async () => {
    const { body } = await home(`age=8&lat=${HOME.lat}&lng=${HOME.lng}`);
    const everyNote = body.shelves.flatMap((shelf) =>
      shelf.books.filter((b) => shelf.notes?.[b.id]).map((b) => b.title),
    );

    expect(everyNote).not.toContain('The Stale One');
    expect(everyNote).not.toContain('The Sold Out One');
    expect(everyNote).not.toContain('Stuart Little');
  });

  it('shows even one real copy nearby, but a library shelf only with a selection', async () => {
    // Near the far bookshop only one book is on a shelf, and no library.
    const { body } = await home(`age=8&lat=${FAR.lat}&lng=${FAR.lng}`);
    const shelf = body.shelves.find((s) => s.key === 'near:any');

    expect(shelf?.books.map((b) => b.title)).toEqual(['Stuart Little']);
    // The shop is on the point itself; distances never read less than 100 m.
    expect(Object.values(shelf?.notes ?? {})).toEqual(['₹299 new · 100 m']);
    expect(titles(body, 'near:borrow')).toBeUndefined();
    expect(body.nearby).toEqual({ radiusKm: 5, books: 1 });
  });

  it('is unchanged without a point', async () => {
    const { body } = await home('age=8');

    expect(body.shelves.some((shelf) => shelf.key.startsWith('near:'))).toBe(false);
    expect(body.shelves.every((shelf) => shelf.notes === undefined)).toBe(true);
    expect(body.nearby).toBeNull();
  });

  it('lifts a nearby book up a list shelf only on pages in the "on" variant', async () => {
    // A precomputed list where the only nearby book (Matilda) is 4th, and a popular list that
    // does not take any of its books.
    const ids = Object.fromEntries(
      (
        await database.pool.query<{ id: string; title: string }>('select id, title from works')
      ).rows.map((r) => [r.title, r.id]),
    );
    const client = new Redis(redis.getConnectionUrl());
    await client
      .multi()
      .set('rec:current', 'r8test')
      .rpush(
        'rec:r8test:popular:8',
        ...['The BFG', 'Charlotte’s Web', 'The Wind in the Willows'].map((t) => must(ids[t])),
      )
      .rpush(
        'rec:r8test:interest:adventure:8',
        ...['Stuart Little', 'The Stale One', 'The Sold Out One', 'Matilda'].map((t) =>
          must(ids[t]),
        ),
      )
      .exec();
    client.disconnect();

    const order: Record<string, string[]> = {};
    // Each page gets a variant at random; 40 pages see both with near certainty.
    for (let i = 0; i < 40 && Object.keys(order).length < 2; i++) {
      const { body } = await home(`age=8&lat=${HOME.lat}&lng=${HOME.lng}`);
      const shelf = body.shelves.find((s) => s.key === 'interest:adventure');
      if (shelf?.experiment?.name === 'local-boost')
        order[shelf.experiment.variant] = shelf.books.map((b) => b.title);
    }

    expect(order.off).toEqual(['Stuart Little', 'The Stale One', 'The Sold Out One', 'Matilda']);
    expect(order.on).toEqual(['Matilda', 'Stuart Little', 'The Stale One', 'The Sold Out One']);
  });

  it('refuses half a point or a point outside India', async () => {
    expect((await home(`age=8&lat=${HOME.lat}`)).status).toBe(400);
    expect((await home('age=8&lat=51.5&lng=-0.12')).status).toBe(400);
  });
});
