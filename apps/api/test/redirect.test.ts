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
  type Database,
  type ResolvedOffer,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { outboundCountsKey } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';
import { ClientAddresses } from '../src/common/client-addresses.js';
import { countDecision, OUTBOUND_PER_HOUR } from '../src/redirect/redirect.controller.js';

const MATILDA = '9780141365466';
const APP_URL = 'http://localhost:3000';
/** What a browser sends when a person clicks a link on our own page. */
const CLICK = {
  'sec-fetch-site': 'same-origin',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-user': '?1',
  'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari',
};

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

describe('countDecision', () => {
  it('counts only a person clicking a link on our own page', () => {
    expect(countDecision('GET', CLICK)).toBe('counted');
    expect(countDecision('GET', { ...CLICK, 'sec-gpc': '1' })).toBe('privacy');
    expect(countDecision('GET', { ...CLICK, 'sec-purpose': 'prefetch' })).toBe('prefetch');
    expect(countDecision('GET', { ...CLICK, purpose: 'prefetch' })).toBe('prefetch');
    expect(countDecision('HEAD', CLICK)).toBe('prefetch');
    expect(countDecision('GET', { ...CLICK, 'sec-fetch-site': 'cross-site' })).toBe('not-a-click');
    expect(countDecision('GET', { ...CLICK, 'sec-fetch-mode': 'no-cors' })).toBe('not-a-click');
    expect(countDecision('GET', {})).toBe('not-a-click');
    expect(countDecision('GET', { ...CLICK, 'user-agent': 'WhatsApp/2.23 link preview' })).toBe(
      'bot',
    );
  });
});

describe('GET /api/v1/r/:offerId', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let redis: Redis;
  const offers: Record<string, string> = {};
  let shopId = '';
  let editionId = '';

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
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
      editions: [{ sourceRef: 'm', isbn13: MATILDA, language: 'en' }],
    });
    editionId = must(await editionIdByIsbn(db, MATILDA));
    const { rows } = await database.pool.query<{ id: string; slug: string }>(`
      insert into providers (slug, name, kind, source, source_ref, website, location) values
        ('lamplight', 'Lamplight Library', 'library', 'osm', 'n/1', null,
          ST_SetSRID(ST_MakePoint(79.083, 21.146), 4326)::geography),
        ('kite', 'Kite Online', 'online-new', 'partner', 's/kite', 'https://www.kite.example', null),
        ('no-site', 'No Site Rentals', 'rental', 'partner', 's/ns', null, null)
      returning id, slug`);
    const id = (slug: string) => must(rows.find((r) => r.slug === slug)).id;
    shopId = id('lamplight');

    const offer = (extra: Partial<ResolvedOffer>): ResolvedOffer => ({
      editionId,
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
    const save = async (name: string, providerId: string, extra: Partial<ResolvedOffer>) => {
      const [saved] = await upsertOffers(db, providerId, [offer(extra)], 'portal', new Date());
      offers[name] = must(saved).id;
    };
    await save('library', shopId, { type: 'borrow', pricePaise: 0 });
    await save('kite', id('kite'), { url: 'https://kite.example/books/matilda' });
    await save('kiteUsed', id('kite'), {
      type: 'used',
      condition: 'good',
      url: 'https://elsewhere.example/matilda',
    });
    await save('noSite', id('no-site'), { type: 'rent', rentalDays: 21, pricePaise: 3_900 });
    await save('soldOut', id('kite'), { type: 'rent', rentalDays: 14, inStock: false });

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redisContainer.getConnectionUrl(),
      API_PORT: '3001',
      APP_URL,
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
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

  beforeEach(async () => {
    await redis.flushdb();
  });

  const go = (path: string, headers: Record<string, string> = CLICK) =>
    app.inject({ method: 'GET', url: `/api/v1/r/${path}`, headers });
  const todayCounts = () => redis.hgetall(outboundCountsKey(new Date().toISOString().slice(0, 10)));

  it('sends a family to directions for a library, counts it, and passes no referrer', async () => {
    const response = await go(must(offers.library));
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(
      'https://www.openstreetmap.org/directions?route=%3B21.146%2C79.083',
    );
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await todayCounts()).toEqual({ [`${shopId}|${editionId}|directions`]: '1' });
  });

  it("sends online buyers to the book's page on the seller's own site, else its website", async () => {
    expect((await go(must(offers.kite))).headers.location).toBe(
      'https://kite.example/books/matilda',
    );
    // This link is on another site: the family goes to the seller's website instead.
    expect((await go(must(offers.kiteUsed))).headers.location).toBe('https://www.kite.example');
    // No website at all: our own page about the place.
    expect((await go(must(offers.noSite))).headers.location).toBe(`${APP_URL}/places/no-site`);
    // A library's website was asked for, and it has none.
    expect((await go(`${must(offers.library)}?to=website`)).headers.location).toBe(
      `${APP_URL}/places/lamplight`,
    );
  });

  it('redirects without counting under Global Privacy Control or without a real click', async () => {
    for (const headers of [
      { ...CLICK, 'sec-gpc': '1' },
      { ...CLICK, 'sec-purpose': 'prefetch' },
      {},
    ]) {
      const response = await go(must(offers.library), headers);
      expect(response.statusCode).toBe(302);
    }
    expect(await todayCounts()).toEqual({});
  });

  it('sends a family to "no longer listed" for a sold-out, hidden or unknown offer', async () => {
    expect((await go(must(offers.soldOut))).headers.location).toBe(
      `${APP_URL}/offer-gone?book=matilda-m`,
    );
    await database.pool.query(`update providers set hidden = true where slug = 'no-site'`);
    expect((await go(must(offers.noSite))).headers.location).toMatch(/\/offer-gone\?book=/);
    expect((await go('00000000-0000-4000-8000-000000000000')).headers.location).toBe(
      `${APP_URL}/offer-gone`,
    );
    expect((await go('not-an-id')).headers.location).toBe(`${APP_URL}/offer-gone`);
    expect(await todayCounts()).toEqual({});
  });

  it('counts in the metrics by action and destination, never by place', async () => {
    await go(must(offers.kite));
    const metrics = await app.inject({ method: 'GET', url: '/api/v1/metrics' });
    const line = metrics.body
      .split('\n')
      .find((l) => l.startsWith('booknearbuy_outbound_redirects_total{action="website"'));
    expect(line).toContain('destination="offer-page"');
    expect(metrics.body).not.toContain(shopId);
  });

  const from = (address: string, remoteAddress = '127.0.0.1') =>
    app.inject({
      method: 'GET',
      url: `/api/v1/r/${must(offers.library)}`,
      headers: { ...CLICK, 'x-forwarded-for': address },
      remoteAddress,
    });
  const directions = () => `${shopId}|${editionId}|directions`;

  it('counts an address once per offer an hour, believing X-Forwarded-For only from our proxy (N8)', async () => {
    await from('198.51.100.1');
    await from('198.51.100.1'); // a reload, or a second tap
    await from('198.51.100.2'); // another family
    // Not our proxy: its X-Forwarded-For is ignored, so inventing addresses makes no new families.
    await from('198.51.100.3', '203.0.113.9');
    await from('198.51.100.4', '203.0.113.9');
    expect(await todayCounts()).toEqual({ [directions()]: '3' });
    // Nothing in Redis holds an address in readable form.
    const keys = await redis.keys('*');
    expect(keys.join(' ')).not.toMatch(/198\.51|203\.0/);
  });

  it('stops counting, but still redirects, past the hourly limit of one address', async () => {
    const addresses = app.get(ClientAddresses, { strict: false });
    const key = await addresses.keyFor({ ip: '198.51.100.7' });
    await redis.set(`rate:${OUTBOUND_PER_HOUR.bucket}:${key}`, OUTBOUND_PER_HOUR.max, 'EX', 3600);
    const response = await from('198.51.100.7');
    expect(response.statusCode).toBe(302);
    expect(await todayCounts()).toEqual({});
  });

  it('sends baseline security headers on every answer', async () => {
    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
  });

  it('gives every answer a request id, keeping a well-formed one from the proxy', async () => {
    const fresh = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(fresh.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const id = 'edge-7f3a9c21-4b8e';
    const kept = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { 'x-request-id': id },
    });
    expect(kept.headers['x-request-id']).toBe(id);

    const injected = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { 'x-request-id': 'bad id" level=fatal' },
    });
    expect(injected.headers['x-request-id']).not.toContain('bad');
  });
});
