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
import { compareResponseSchema } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';
import { compareCacheKey } from '../src/ranking/compare.controller.js';

const MATILDA = '9780141365466';
// Sitabuldi, Nagpur; 0.009 degrees of latitude is about 1 km.
const ORIGIN = { lat: 21.146, lng: 79.083 };

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

describe('GET /api/v1/editions/:isbn/offers', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let client: Redis;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    const { db } = database;
    await upsertBook(db, {
      source: 'test',
      sourceRef: 'm',
      title: 'Matilda',
      authors: ['Roald Dahl'],
      subjects: ['Juvenile fiction'],
      kind: 'fiction',
      age: { from: 8, to: 12, source: 'rule' },
      language: 'en',
      sourcePopularity: 900,
      editions: [{ sourceRef: 'm', isbn13: MATILDA, language: 'en' }],
    });
    const edition = must(await editionIdByIsbn(db, MATILDA));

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
        { ...base, kind: 'library', sourceRef: 'n/1', name: 'Lamplight Library', ...ORIGIN },
        {
          ...base,
          kind: 'bookstore',
          sourceRef: 'n/2',
          name: 'Ruled Margin Books',
          lat: ORIGIN.lat + 0.027,
          lng: ORIGIN.lng,
        },
      ],
      new Date(),
    );
    await database.pool.query(`
      insert into providers (slug, name, kind, source, source_ref)
      values ('kite-online', 'Kite Online', 'online-new', 'partner', 's/kite')`);
    const ids = Object.fromEntries(
      (
        await database.pool.query<{ id: string; name: string }>('select id, name from providers')
      ).rows.map((r) => [r.name, r.id]),
    );
    const offer = (extra: Partial<ResolvedOffer>): ResolvedOffer => ({
      editionId: edition,
      type: 'new',
      pricePaise: 29_900,
      depositPaise: null,
      rentalDays: null,
      condition: null,
      copies: null,
      inStock: true,
      note: null,
      url: null,
      ...extra,
    });
    const now = new Date();
    await upsertOffers(
      db,
      must(ids['Lamplight Library']),
      [offer({ type: 'borrow', pricePaise: 0, copies: 1 })],
      'portal',
      now,
    );
    await upsertOffers(
      db,
      must(ids['Ruled Margin Books']),
      [offer({ pricePaise: 27_500 })],
      'csv',
      now,
    );
    await upsertOffers(db, must(ids['Kite Online']), [offer({ pricePaise: 25_000 })], 'sync', now);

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
    client = new Redis(redis.getConnectionUrl());
  });

  afterAll(async () => {
    client?.disconnect();
    await app?.close();
    await database?.close();
    await postgres?.stop();
    await redis?.stop();
  });

  const get = (url: string) => app.inject({ method: 'GET', url });

  it('ranks places by distance band and lists online sellers apart', async () => {
    const response = await get(
      `/api/v1/editions/978-0-14-136546-6/offers?lat=${ORIGIN.lat}&lng=${ORIGIN.lng}`,
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const body = compareResponseSchema.parse(response.json());
    expect(body.isbn13).toBe(MATILDA);
    expect(body.physical.map((o) => [o.provider.name, o.band])).toEqual([
      ['Lamplight Library', 0],
      ['Ruled Margin Books', 1],
    ]);
    expect(body.physical[1]?.distanceKm).toBeCloseTo(3, 0);
    expect(body.online.map((o) => o.provider.name)).toEqual(['Kite Online']);
    expect(body.nearestId).toBe(body.physical[0]?.id);
    // Owning: the online seller is cheapest; a free loan is not owning.
    expect(body.cheapestToOwnId).toBe(body.online[0]?.id);
  });

  it('caches the list for the edition only, never the point', async () => {
    await client.del(compareCacheKey(MATILDA));
    const first = await get(`/api/v1/editions/${MATILDA}/offers?lat=21.2&lng=79.1`);
    const second = await get(`/api/v1/editions/${MATILDA}/offers?lat=21.3&lng=79.2`);
    expect(first.headers['x-cache']).toBe('miss');
    expect(second.headers['x-cache']).toBe('hit');
    const cached = must(await client.get(compareCacheKey(MATILDA)));
    expect(cached).not.toContain('21.2');
    expect(cached).not.toContain('79.1,');
    // A different point still gets its own distances from the shared list.
    const a = compareResponseSchema.parse(first.json()).physical[0]?.distanceKm;
    const b = compareResponseSchema.parse(second.json()).physical[0]?.distanceKm;
    expect(a).not.toBe(b);
  });

  it('works without a point, and refuses half a point, a point abroad and a bad ISBN', async () => {
    const noPoint = compareResponseSchema.parse(
      (await get(`/api/v1/editions/${MATILDA}/offers`)).json(),
    );
    expect(noPoint.physical.every((o) => o.distanceKm === null)).toBe(true);
    expect(noPoint.nearestId).toBeNull();

    expect((await get(`/api/v1/editions/${MATILDA}/offers?lat=21.1`)).statusCode).toBe(400);
    expect((await get(`/api/v1/editions/${MATILDA}/offers?lat=51.5&lng=-0.1`)).statusCode).toBe(
      400,
    );
    expect((await get('/api/v1/editions/12345/offers')).statusCode).toBe(400);
    expect((await get('/api/v1/editions/9780000000002/offers')).statusCode).toBe(404);
  });
});
