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
  type Database,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import {
  accountExportSchema,
  childListResponseSchema,
  NOTIFY_QUEUE,
  RECOMMENDATIONS_QUEUE,
  SESSION_COOKIE,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

const APP_URL = 'http://localhost:3000';
const year = new Date().getFullYear();
const asha = {
  nickname: 'Asha',
  birthYear: year - 8,
  schoolBoard: 'cbse',
  readingLevel: 'growing',
  languages: ['en', 'hi'],
  interests: ['animals', 'funny'],
};

describe('child profiles and data rights: /api/v1/children, /api/v1/account', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let notify: Queue;
  let parent = '';
  let otherParent = '';
  let ashaId = '';

  async function signedInParent(email: string): Promise<string> {
    const account = await createAccount(database.db, {
      email,
      passwordHash: await hashPassword('the parent password'),
      termsVersion: 'test',
    });
    if (!account) throw new Error('no account');
    await markEmailVerified(database.db, account.id);
    return (await createSession(database.db, account.id)).token;
  }

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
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
    notify = new Queue(NOTIFY_QUEUE, { connection: { url: redis.getConnectionUrl() } });
    parent = await signedInParent('parent@example.com');
    otherParent = await signedInParent('other@example.com');
  });

  afterAll(async () => {
    await notify?.close();
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    session?: string,
    payload?: object,
    origin = APP_URL,
  ) =>
    app.inject({
      method,
      url: `/api/v1/${url}`,
      headers: {
        origin,
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: `${SESSION_COOKIE}=${session}` } : {}),
      },
      payload,
    });

  it('needs a signed-in parent', async () => {
    expect((await call('GET', 'children')).statusCode).toBe(401);
    expect(
      (await call('POST', 'children', undefined, { child: asha, consent: true })).statusCode,
    ).toBe(401);
  });

  it('will not save a child without the parent’s consent', async () => {
    const response = await call('POST', 'children', parent, { child: asha, consent: false });
    expect(response.statusCode).toBe(400);
    expect(response.json().problems[0].field).toBe('consent');
  });

  it('adds a child and works out the reading age', async () => {
    const response = await call('POST', 'children', parent, { child: asha, consent: true });

    expect(response.statusCode).toBe(201);
    const { child } = response.json();
    expect(child).toMatchObject({ nickname: 'Asha', age: { from: 7, to: 8 }, schoolClass: null });
    ashaId = child.id;
    const list = childListResponseSchema.parse((await call('GET', 'children', parent)).json());
    expect(list.children.map((c) => c.nickname)).toEqual(['Asha']);
  });

  it('refuses a year of birth outside ages 6 to 14, naming the field', async () => {
    const response = await call('PUT', `children/${ashaId}`, parent, {
      ...asha,
      birthYear: year - 3,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().problems[0].field).toBe('birthYear');
  });

  it('updates the child', async () => {
    const response = await call('PUT', `children/${ashaId}`, parent, {
      ...asha,
      birthYear: null,
      schoolClass: 4,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().child).toMatchObject({ schoolClass: 4, age: { from: 9, to: 10 } });
  });

  it('queues one rebuild of the lists, so a new profile soon gets its own', async () => {
    // Adding and then updating Asha above: still a single waiting rebuild.
    const queue = new Queue(RECOMMENDATIONS_QUEUE, {
      connection: { url: redis.getConnectionUrl() },
    });
    expect(await queue.getDelayedCount()).toBe(1);
    await queue.close();
  });

  it('hides a child from every other family: 404, as if it did not exist', async () => {
    expect((await call('GET', `children/${ashaId}`, otherParent)).statusCode).toBe(404);
    expect((await call('PUT', `children/${ashaId}`, otherParent, asha)).statusCode).toBe(404);
    expect((await call('DELETE', `children/${ashaId}`, otherParent)).statusCode).toBe(404);
    expect((await call('GET', 'children', otherParent)).json()).toEqual({ children: [] });
  });

  it('refuses changes sent from another website', async () => {
    const response = await call(
      'DELETE',
      `children/${ashaId}`,
      parent,
      undefined,
      'https://evil.example',
    );
    expect(response.statusCode).toBe(403);
  });

  it('exports everything kept about the family as a downloadable file', async () => {
    const response = await call('GET', 'account/export', parent);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toContain('attachment');
    const data = accountExportSchema.parse(response.json());
    expect(data.account.email).toBe('parent@example.com');
    expect(data.children.map((c) => c.nickname)).toEqual(['Asha']);
    expect(data.consents).toEqual([
      expect.objectContaining({ purpose: 'child-profile', childNickname: 'Asha' }),
    ]);
  });

  it('deletes a child', async () => {
    expect((await call('DELETE', `children/${ashaId}`, parent)).statusCode).toBe(204);
    expect((await call('GET', `children/${ashaId}`, parent)).statusCode).toBe(404);
  });

  it('deletes the whole account only with the right password, then signs out', async () => {
    await call('POST', 'children', parent, { child: asha, consent: true });

    const wrong = await call('POST', 'account/delete', parent, { password: 'not it' });
    expect(wrong.statusCode).toBe(403);

    const right = await call('POST', 'account/delete', parent, { password: 'the parent password' });
    expect(right.statusCode).toBe(204);
    expect(right.cookies.find((c) => c.name === SESSION_COOKIE)?.value).toBe('');
    expect((await call('GET', 'children', parent)).statusCode).toBe(401);

    const { rows } = await database.pool.query(
      `select (select count(*) from accounts where email_key = 'parent@example.com')::int as accounts,
              (select count(*) from child_profiles)::int as children`,
    );
    expect(rows[0]).toEqual({ accounts: 0, children: 0 });
    const emails = await notify.getJobs(['waiting']);
    expect(emails.map((job) => job.data.subject)).toContain('Your BookNearBuy account is deleted');
  });
});
