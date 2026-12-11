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
  signWebhook,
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
  SESSION_COOKIE,
  WEBHOOKS_QUEUE,
  webhookAcceptedSchema,
  webhookSettingsSchema,
  type WebhookEndpoint,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const APP_URL = 'http://localhost:3000';

describe('partner webhooks: /api/v1/webhooks, /api/v1/portal/places/:id/webhook', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let webhooks: Queue;
  let owner = '';
  let stranger = '';
  let shopId = '';
  let endpoint: WebhookEndpoint;

  async function signedIn(email: string): Promise<{ token: string; id: string }> {
    const account = must(
      await createAccount(database.db, {
        email,
        passwordHash: await hashPassword('a long enough password'),
        termsVersion: 'test',
      }),
    );
    await markEmailVerified(database.db, account.id);
    return { token: (await createSession(database.db, account.id)).token, id: account.id };
  }

  const portal = (method: 'GET' | 'POST', path: string, session: string) =>
    app.inject({
      method,
      url: `/api/v1/portal/places/${shopId}/${path}`,
      headers: { origin: APP_URL, cookie: `${SESSION_COOKIE}=${session}` },
    });

  const message = (eventId: string, extra: object = {}) => ({
    eventId,
    event: 'offers.updated',
    occurredAt: new Date().toISOString(),
    offers: [{ isbn: '9780141365466', type: 'new', pricePaise: 29_900, copies: 2 }],
    ...extra,
  });

  /** Sends a body exactly as a partner would, signed unless told otherwise. */
  const deliver = (
    body: object | string,
    options: { secret?: string; timestamp?: number; url?: string; signature?: string } = {},
  ) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
    return app.inject({
      method: 'POST',
      url: options.url ?? new URL(endpoint.url).pathname,
      headers: {
        'content-type': 'application/json',
        'x-bnb-timestamp': String(timestamp),
        'x-bnb-signature':
          options.signature ?? signWebhook(options.secret ?? endpoint.secret, timestamp, raw),
      },
      payload: raw,
    });
  };

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    await upsertProviders(
      database.db,
      [
        {
          source: 'osm',
          sourceRef: 'node/1',
          name: 'Ruled Margin Books',
          kind: 'bookstore',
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
    shopId = must(
      (await database.pool.query<{ id: string }>('select id from providers')).rows[0],
    ).id;

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      APP_URL,
      WEBHOOK_SIGNING_KEY: 'a-test-webhook-signing-key-of-enough-length',
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage: createMemoryStorage() });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    webhooks = new Queue(WEBHOOKS_QUEUE, { connection: { url: redis.getConnectionUrl() } });

    const manager = await signedIn('owner@example.com');
    owner = manager.token;
    stranger = (await signedIn('stranger@example.com')).token;
    await database.pool.query(
      'insert into provider_members (account_id, provider_id) values ($1, $2)',
      [manager.id, shopId],
    );
  });

  afterAll(async () => {
    await webhooks?.close();
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  it('gives a place one address and secret, only to its managers', async () => {
    expect((await portal('GET', 'webhook', stranger)).statusCode).toBe(404);
    expect(webhookSettingsSchema.parse((await portal('GET', 'webhook', owner)).json())).toEqual({
      endpoint: null,
      deliveries: [],
    });
    const created = webhookSettingsSchema.parse((await portal('POST', 'webhook', owner)).json());
    endpoint = must(created.endpoint, 'endpoint');
    expect(endpoint.url).toBe(`${APP_URL}/api/v1/webhooks/offers/${endpoint.id}`);
    expect(endpoint.secret).toMatch(/^whsec_/);
    const again = webhookSettingsSchema.parse((await portal('POST', 'webhook', owner)).json());
    expect(again.endpoint).toEqual(endpoint);
  });

  it('accepts a signed message once, queues it, and answers a repeat as a duplicate', async () => {
    const first = await deliver(message('evt-1'));
    expect(first.statusCode).toBe(202);
    const accepted = webhookAcceptedSchema.parse(first.json());
    expect(accepted.status).toBe('accepted');
    const job = await webhooks.getJob(`webhook-${accepted.deliveryId}`);
    expect(job?.data).toEqual({ deliveryId: accepted.deliveryId });

    const repeat = await deliver(message('evt-1'));
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toEqual({ status: 'duplicate', deliveryId: accepted.deliveryId });

    const settings = webhookSettingsSchema.parse((await portal('GET', 'webhook', owner)).json());
    expect(settings.deliveries).toEqual([
      expect.objectContaining({ eventId: 'evt-1', status: 'queued', offersTotal: 1 }),
    ]);
  });

  it('refuses unsigned, wrongly signed, replayed and unknown-address messages', async () => {
    const body = message('evt-2');
    expect((await deliver(body, { signature: '' })).statusCode).toBe(401);
    expect((await deliver(body, { secret: 'whsec_guess' })).statusCode).toBe(401);
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    const replay = await deliver(body, { timestamp: tenMinutesAgo });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().message).toMatch(/5 minutes/);
    // Signed for one body, sent with another.
    const raw = JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    const swapped = await deliver(message('evt-3'), {
      signature: signWebhook(endpoint.secret, ts, raw),
      timestamp: ts,
    });
    expect(swapped.statusCode).toBe(401);
    const unknown = await deliver(body, {
      url: '/api/v1/webhooks/offers/00000000-0000-4000-8000-000000000000',
    });
    expect(unknown.statusCode).toBe(404);
    expect(await webhooks.getJobCountByTypes('waiting', 'delayed', 'active')).toBe(1);
  });

  it('checks the message only after the signature, with field-level problems', async () => {
    const response = await deliver(message('evt-4', { offers: [{ isbn: '1', type: 'swap' }] }));
    expect(response.statusCode).toBe(400);
    expect(response.json().problems.length).toBeGreaterThan(0);
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    expect((await deliver(message('evt-5', { occurredAt: future }))).statusCode).toBe(400);
  });

  it('a new secret refuses messages signed with the old one', async () => {
    const old = endpoint.secret;
    const rotated = webhookSettingsSchema.parse(
      (await portal('POST', 'webhook/rotate', owner)).json(),
    );
    endpoint = must(rotated.endpoint);
    expect(endpoint.secret).not.toBe(old);
    expect((await deliver(message('evt-6'), { secret: old })).statusCode).toBe(401);
    expect((await deliver(message('evt-6'))).statusCode).toBe(202);
    expect((await portal('POST', 'webhook/rotate', stranger)).statusCode).toBe(404);
  });
});
