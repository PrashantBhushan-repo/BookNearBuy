import 'reflect-metadata';
import {
  apiEnvSchema,
  createAccount,
  createDatabase,
  createMemoryStorage,
  createSession,
  hashPassword,
  loadEnv,
  markEmailVerified,
  runMigrations,
  upsertProviders,
  type Database,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { SESSION_COOKIE, syncListSchema, syncSchema } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

const APP_URL = 'http://localhost:3000';

describe('partner feeds: /api/v1/admin/syncs', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let parent = '';
  let slug = '';

  const call = (
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    payload?: object,
    auth: { token?: string; session?: string } = { token: TEST_ADMIN_TOKEN },
  ) =>
    app.inject({
      method,
      url: `/api/v1/admin/syncs${path}`,
      headers: {
        origin: APP_URL,
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(auth.token ? { authorization: `Bearer ${auth.token}` } : {}),
        ...(auth.session ? { cookie: `${SESSION_COOKIE}=${auth.session}` } : {}),
      },
      payload,
    });

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    await upsertProviders(
      database.db,
      [
        {
          source: 'osm',
          sourceRef: 'node/7',
          name: 'Town Children Library',
          kind: 'library',
          lat: 21.14,
          lng: 79.065,
          address: null,
          area: null,
          city: 'Nagpur',
          state: 'Maharashtra',
          pincode: null,
          phone: null,
          website: null,
          openingHours: null,
          sourceUpdatedAt: null,
        },
      ],
      new Date(),
    );
    slug = (await database.pool.query<{ slug: string }>('select slug from providers')).rows[0]
      ?.slug as string;
    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      APP_URL,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage: createMemoryStorage() });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const account = await createAccount(database.db, {
      email: 'parent@example.com',
      passwordHash: await hashPassword('a long enough password'),
      termsVersion: 'test',
    });
    if (!account) throw new Error('no account');
    await markEmailVerified(database.db, account.id);
    parent = (await createSession(database.db, account.id)).token;
  });

  afterAll(async () => {
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  it('is for editors only: the worker fetches whatever address is saved', async () => {
    expect((await call('GET', '', undefined, {})).statusCode).toBe(401);
    expect((await call('GET', '', undefined, { session: parent })).statusCode).toBe(403);
    const list = await call('GET', '');
    expect(syncListSchema.parse(list.json())).toEqual({ syncs: [] });
  });

  it('adds feeds for a library and a new online seller, checking the input', async () => {
    const library = await call('POST', '', {
      placeSlug: slug,
      format: 'library-holdings',
      url: 'https://library.example/holdings',
    });
    expect(library.statusCode).toBe(201);
    expect(syncSchema.parse(library.json())).toMatchObject({ intervalMinutes: 360 });
    expect(library.json()).not.toHaveProperty('etag');

    const seller = await call('POST', '', {
      newPlace: {
        name: 'Paper Kite Books Online',
        kind: 'online-new',
        website: 'https://kite.example',
      },
      format: 'offers-feed',
      url: 'https://kite.example/feed.json',
      intervalMinutes: 60,
    });
    expect(seller.statusCode).toBe(201);

    const both = await call('POST', '', {
      placeSlug: slug,
      newPlace: { name: 'X', kind: 'rental', website: 'https://x.example' },
      format: 'offers-feed',
      url: 'https://x.example/feed',
    });
    expect(both.statusCode).toBe(400);
    const ftp = await call('POST', '', {
      placeSlug: slug,
      format: 'offers-feed',
      url: 'ftp://x.example/f',
    });
    expect(ftp.statusCode).toBe(400);
    const often = await call('POST', '', {
      placeSlug: slug,
      format: 'offers-feed',
      url: 'https://x.example/f',
      intervalMinutes: 1,
    });
    expect(often.statusCode).toBe(400);
    const missing = await call('POST', '', {
      placeSlug: 'nope',
      format: 'offers-feed',
      url: 'https://x.example/f',
    });
    expect(missing.statusCode).toBe(404);
    const again = await call('POST', '', {
      placeSlug: slug,
      format: 'library-holdings',
      url: 'https://library.example/holdings',
    });
    expect(again.statusCode).toBe(409);
  });

  it('pauses, resumes and runs a feed now', async () => {
    const [sync] = syncListSchema.parse((await call('GET', '')).json()).syncs;
    const id = sync?.id ?? '';
    const paused = await call('PATCH', `/${id}`, { enabled: false });
    expect(syncSchema.parse(paused.json()).enabled).toBe(false);
    expect((await call('POST', `/${id}/run`)).statusCode).toBe(404);
    await call('PATCH', `/${id}`, { enabled: true });
    const run = await call('POST', `/${id}/run`);
    expect(run.statusCode).toBe(202);
    expect(new Date(syncSchema.parse(run.json()).nextRunAt).getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
  });
});
