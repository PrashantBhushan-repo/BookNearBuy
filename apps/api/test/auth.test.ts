import 'reflect-metadata';
import { apiEnvSchema, createMemoryStorage, loadEnv, runMigrations } from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import { meResponseSchema, NOTIFY_QUEUE, SESSION_COOKIE } from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

const APP_URL = 'http://localhost:3000';
const json = { 'content-type': 'application/json', origin: APP_URL };
const parent = {
  email: 'Meera.Parent@example.com',
  password: 'ten letters or more',
  displayName: 'Meera',
};

describe('parent accounts: /api/v1/auth', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let app: NestFastifyApplication;
  let notify: Queue;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      APP_URL,
      TRUSTED_ORIGINS: 'http://127.0.0.1:3100',
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage: createMemoryStorage() });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    notify = new Queue(NOTIFY_QUEUE, { connection: { url: redis.getConnectionUrl() } });
  });

  afterAll(async () => {
    await notify?.close();
    await app?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  const post = (path: string, payload: object, headers: Record<string, string> = json) =>
    app.inject({ method: 'POST', url: `/api/v1/auth/${path}`, headers, payload });
  const me = (cookie?: string) =>
    app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
    });

  /** Emails the API queued for the worker, newest last. */
  async function emailsTo(address: string) {
    const jobs = await notify.getJobs(['waiting', 'delayed', 'completed']);
    return jobs
      .filter((job) => job.data.to.toLowerCase() === address.toLowerCase())
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((job) => job.data as { subject: string; text: string });
  }
  const tokenIn = (text: string) => /token=([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? '';
  const sessionCookie = (response: { cookies: { name: string; value: string }[] }) =>
    response.cookies.find((c) => c.name === SESSION_COOKIE);

  let verifyToken = '';
  let session = '';

  it('signs up a parent and queues a confirmation email with a one-time link', async () => {
    const response = await post('signup', { ...parent, confirmAdult: true, acceptTerms: true });

    expect(response.statusCode).toBe(202);
    const [email] = await emailsTo(parent.email);
    expect(email?.subject).toBe('Confirm your email for BookNearBuy');
    expect(email?.text).toContain('Hello Meera,');
    expect(email?.text).toContain(`${APP_URL}/verify-email?token=`);
    verifyToken = tokenIn(email?.text ?? '');
    expect(verifyToken).toHaveLength(43);
  });

  it('answers a second sign-up for the same address exactly the same, and tells the owner', async () => {
    const first = await post('signup', {
      email: 'new.person@example.com',
      password: 'another long password',
      confirmAdult: true,
      acceptTerms: true,
    });
    const again = await post('signup', {
      email: 'MEERA.parent@example.com',
      password: 'someone else trying',
      confirmAdult: true,
      acceptTerms: true,
    });

    expect(again.statusCode).toBe(first.statusCode);
    expect(again.json()).toEqual(first.json());
    const emails = await emailsTo(parent.email);
    expect(emails.at(-1)?.subject).toBe('You already have a BookNearBuy account');
  });

  it('requires an adult who accepts the terms, and a long enough password', async () => {
    const response = await post('signup', {
      email: 'kid@example.com',
      password: 'short',
      confirmAdult: false,
      acceptTerms: true,
    });

    expect(response.statusCode).toBe(400);
    const fields = (response.json().problems as { field: string }[]).map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(['password', 'confirmAdult']));
  });

  it('will not sign in before the email is confirmed', async () => {
    const response = await post('login', { email: parent.email, password: parent.password });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe('email-not-verified');
  });

  it('confirms the email once and signs the parent in with a safe cookie', async () => {
    const response = await post('verify-email', { token: verifyToken });

    expect(response.statusCode).toBe(200);
    expect(meResponseSchema.parse(response.json()).account).toMatchObject({
      email: parent.email,
      emailVerified: true,
      adultCheck: 'self-declared',
    });
    const cookie = sessionCookie(response);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    session = cookie?.value ?? '';

    expect((await post('verify-email', { token: verifyToken })).statusCode).toBe(403);
  });

  it('says who is signed in, and nobody without a valid cookie', async () => {
    expect((await me(session)).json().account.displayName).toBe('Meera');
    expect((await me()).statusCode).toBe(401);
    expect((await me('not-a-real-session')).statusCode).toBe(401);
  });

  it('signs in with the right password, whatever the capitals in the address', async () => {
    const response = await post('login', {
      email: 'meera.PARENT@example.com',
      password: parent.password,
    });
    expect(response.statusCode).toBe(200);
    expect(sessionCookie(response)?.value).toHaveLength(43);
  });

  it('gives the same answer for a wrong password and an unknown address', async () => {
    const wrong = await post('login', { email: parent.email, password: 'not the password' });
    const unknown = await post('login', {
      email: 'nobody@example.com',
      password: 'not the password',
    });

    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().message).toBe(wrong.json().message);
  });

  it('blocks an address after five wrong passwords', async () => {
    const victim = 'new.person@example.com';
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push(
        (await post('login', { email: victim, password: `guess number ${i}` })).statusCode,
      );
    }
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('refuses requests sent from another website', async () => {
    const response = await post(
      'login',
      { email: parent.email, password: parent.password },
      { 'content-type': 'application/json', origin: 'https://evil.example' },
    );
    expect(response.statusCode).toBe(403);
  });

  it('accepts the other local addresses listed in TRUSTED_ORIGINS', async () => {
    const response = await post(
      'forgot-password',
      { email: parent.email },
      { 'content-type': 'application/json', origin: 'http://127.0.0.1:3100' },
    );
    expect(response.statusCode).toBe(202);
  });

  it('signs out: the old cookie stops working', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { origin: APP_URL, cookie: `${SESSION_COOKIE}=${session}` },
    });

    expect(response.statusCode).toBe(204);
    expect((await me(session)).statusCode).toBe(401);
  });

  it('resets a forgotten password, signing out every other device', async () => {
    const login = await post('login', { email: parent.email, password: parent.password });
    const otherDevice = sessionCookie(login)?.value ?? '';

    expect((await post('forgot-password', { email: 'nobody@example.com' })).statusCode).toBe(202);
    expect((await post('forgot-password', { email: parent.email })).statusCode).toBe(202);
    const resetEmail = (await emailsTo(parent.email)).at(-1);
    expect(resetEmail?.subject).toBe('Set a new password for BookNearBuy');

    const reset = await post('reset-password', {
      token: tokenIn(resetEmail?.text ?? ''),
      password: 'a brand new long password',
    });
    expect(reset.statusCode).toBe(200);
    expect((await me(otherDevice)).statusCode).toBe(401);
    expect((await me(sessionCookie(reset)?.value)).statusCode).toBe(200);
    expect((await emailsTo(parent.email)).at(-1)?.subject).toBe(
      'Your BookNearBuy password was changed',
    );

    expect(
      (await post('login', { email: parent.email, password: 'a brand new long password' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await post('login', { email: parent.email, password: parent.password })).statusCode,
    ).toBe(401);
  });
});
