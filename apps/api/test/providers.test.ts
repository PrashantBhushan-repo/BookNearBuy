import 'reflect-metadata';
import {
  apiEnvSchema,
  createDatabase,
  createMemoryStorage,
  loadEnv,
  runMigrations,
  upsertPincodes,
  upsertProviders,
  type Database,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import {
  importRunSchema,
  nearbyResponseSchema,
  pincodeLocationSchema,
  providerDetailSchema,
  type ProviderImportRow,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, loggablePath } from '../src/create-app.js';

const place = (ref: string, name: string, lat: number, lng: number, kind = 'bookstore') =>
  ({
    source: 'osm',
    sourceRef: ref,
    name,
    kind,
    lat,
    lng,
    address: null,
    area: null,
    city: 'Nagpur',
    state: 'Maharashtra',
    pincode: null,
    phone: null,
    website: 'https://example.in',
    openingHours: 'Mo-Sa 10:00-20:00',
    sourceUpdatedAt: '2025-03-04T05:06:07Z',
  }) as ProviderImportRow;

describe('places near you: /api/v1/providers and /api/v1/locations', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    await upsertProviders(database.db, [
      place('node/1', 'Sitabuldi Books', 21.1465, 79.0835),
      place('node/2', 'Ward Library', 21.152, 79.088, 'library'),
      place('node/3', 'Pune Book House', 18.52, 73.856),
    ]);
    await upsertPincodes(database.db, [
      {
        pincode: '440012',
        place: 'Sitabuldi',
        district: 'Nagpur',
        state: 'Maharashtra',
        lat: 21.14612,
        lng: 79.08349,
      },
    ]);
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
  });

  afterAll(async () => {
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  const get = (url: string) => app.inject({ method: 'GET', url: `/api/v1/${url}` });

  it('lists places near a point, nearest first, and never caches the answer', async () => {
    const response = await get('providers/near?lat=21.1461&lng=79.0834&radius=5000');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const body = nearbyResponseSchema.parse(response.json());
    expect(body.providers.map((p) => p.name)).toEqual(['Sitabuldi Books', 'Ward Library']);
    expect(body.counts).toEqual({ bookstore: 1, library: 1 });
    expect(body.providers[0]?.sourceUpdatedAt).toBe('2025-03-04T05:06:07.000Z');
  });

  it('filters by kind, and refuses points outside India or odd radii', async () => {
    const libraries = nearbyResponseSchema.parse(
      (await get('providers/near?lat=21.146&lng=79.083&kind=library')).json(),
    );
    expect(libraries.providers.map((p) => p.name)).toEqual(['Ward Library']);
    expect((await get('providers/near?lat=51.5&lng=-0.12')).statusCode).toBe(400);
    expect((await get('providers/near?lat=21.1&lng=79.1&radius=900000')).statusCode).toBe(400);
    expect((await get('providers/near?lat=21.1&lng=79.1&kind=online-new')).statusCode).toBe(400);
  });

  it('opens one place, with its distance and a link to correct it at the source', async () => {
    const response = await get('providers/sitabuldi-books-nagpur-n1?lat=21.146&lng=79.083');
    expect(response.statusCode).toBe(200);
    const detail = providerDetailSchema.parse(response.json());
    expect(detail).toMatchObject({
      name: 'Sitabuldi Books',
      openingHours: 'Mo-Sa 10:00-20:00',
      sourceUrl: 'https://www.openstreetmap.org/node/1',
    });
    expect(detail.distanceMeters).toBeLessThan(100);
    expect((await get('providers/no-such-place')).statusCode).toBe(404);
    expect((await get('providers/sitabuldi-books-nagpur-n1?lat=21.1')).statusCode).toBe(400);
  });

  it('turns a PIN code into a rounded point', async () => {
    const response = await get('locations/pincode/440012');
    expect(response.statusCode).toBe(200);
    expect(pincodeLocationSchema.parse(response.json())).toEqual({
      pincode: '440012',
      place: 'Sitabuldi',
      district: 'Nagpur',
      state: 'Maharashtra',
      lat: 21.146,
      lng: 79.083,
    });
    expect((await get('locations/pincode/999999')).statusCode).toBe(404);
    expect((await get('locations/pincode/44001')).statusCode).toBe(400);
  });

  it('accepts places and PIN code files from admins only, and queues them', async () => {
    const upload = (url: string, body: string, type: string, token?: string) =>
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/${url}`,
        headers: { 'content-type': type, ...(token ? { authorization: `Bearer ${token}` } : {}) },
        payload: body,
      });
    const line = JSON.stringify(place('node/9', 'New Shop', 21.1, 79.1));
    expect((await upload('places', line, 'application/x-ndjson')).statusCode).toBe(401);

    const places = await upload(
      'places?source=osm',
      line,
      'application/x-ndjson',
      TEST_ADMIN_TOKEN,
    );
    expect(places.statusCode).toBe(202);
    expect(importRunSchema.parse(places.json())).toMatchObject({
      kind: 'places',
      status: 'running',
    });

    const pins = await upload(
      'places/pincodes',
      '440001\tNagpur GPO\tNagpur\tMaharashtra\t21.15\t79.08\n',
      'text/tab-separated-values',
      TEST_ADMIN_TOKEN,
    );
    expect(pins.statusCode).toBe(202);
    expect(
      (await upload('places/pincodes', ' ', 'text/tab-separated-values', TEST_ADMIN_TOKEN))
        .statusCode,
    ).toBe(400);

    const queue = new Queue('catalog', { connection: { url: redisContainer.getConnectionUrl() } });
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.map((j) => j.name).sort()).toEqual(['import-pincodes', 'import-places']);
    await queue.close();
  });
});

describe('request logs', () => {
  it('keep the path but never the point or the PIN code', () => {
    expect(loggablePath('/api/v1/providers/near?lat=21.146&lng=79.083')).toBe(
      '/api/v1/providers/near',
    );
    expect(loggablePath('/api/v1/locations/pincode/440012')).toBe(
      '/api/v1/locations/pincode/:pincode',
    );
    expect(loggablePath('/api/v1/providers/crossword-n1?lat=21.1&lng=79.1')).toBe(
      '/api/v1/providers/crossword-n1',
    );
  });
});
