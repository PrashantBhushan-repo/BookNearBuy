import 'reflect-metadata';
import {
  apiEnvSchema,
  createAccount,
  createDatabase,
  createMemoryStorage,
  createSession,
  loadEnv,
  markEmailVerified,
  runMigrations,
  upsertBook,
  type Database,
  type NormalizedBook,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import {
  RECOMMENDATIONS_QUEUE,
  reviewListResponseSchema,
  reviewResultSchema,
  SESSION_COOKIE,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

describe('book review tool: /api/v1/admin/review', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let editorSession = '';
  let parentSession = '';
  const ids: Record<string, string> = {};

  const teenNovel: NormalizedBook = {
    source: 'test',
    sourceRef: 'teen',
    title: 'Glass City Nights',
    authors: ['Someone Grown'],
    subjects: ['Young adult fiction', 'Romance'],
    kind: 'fiction',
    age: { from: 12, to: 14, source: 'rule' },
    language: 'en',
    editions: [{ sourceRef: 'teen', language: 'en' }],
  };
  const picture: NormalizedBook = {
    ...teenNovel,
    sourceRef: 'pic',
    title: 'The Tiger Who Came to Tea',
    authors: ['Judith Kerr'],
    subjects: ['Picture books'],
    kind: 'picture-book',
    age: { from: 6, to: 7, source: 'source' },
    editions: [{ sourceRef: 'pic', language: 'en' }],
  };

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    ids.teen = (await upsertBook(database.db, teenNovel)).workId;
    ids.pic = (await upsertBook(database.db, picture)).workId;

    const editor = await createAccount(database.db, {
      email: 'Editor@Example.com',
      passwordHash: 'x',
      termsVersion: 't',
    });
    const parent = await createAccount(database.db, {
      email: 'parent@example.com',
      passwordHash: 'x',
      termsVersion: 't',
    });
    if (!editor || !parent) throw new Error('accounts');
    await markEmailVerified(database.db, editor.id);
    editorSession = (await createSession(database.db, editor.id)).token;
    parentSession = (await createSession(database.db, parent.id)).token;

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

  const call = (
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    auth: { session?: string; token?: string; origin?: string } = {},
    payload?: object,
  ) =>
    app.inject({
      method,
      url: `/api/v1/${url}`,
      headers: {
        ...(auth.session ? { cookie: `${SESSION_COOKIE}=${auth.session}` } : {}),
        ...(auth.token ? { authorization: `Bearer ${auth.token}` } : {}),
        ...(auth.origin ? { origin: auth.origin } : {}),
      },
      ...(payload ? { payload } : {}),
    });
  const asEditor = { session: '' };

  it('lets in only editors and the admin token', async () => {
    expect((await call('GET', 'admin/review/books')).statusCode).toBe(401);
    expect((await call('GET', 'admin/review/books', { token: 'wrong' })).statusCode).toBe(401);
    expect((await call('GET', 'admin/review/books', { session: parentSession })).statusCode).toBe(
      403,
    );
    expect((await call('GET', 'admin/review/books', { token: TEST_ADMIN_TOKEN })).statusCode).toBe(
      200,
    );
  });

  it('grants the editor role only with the admin token', async () => {
    const body = { email: 'editor@example.com', isAdmin: true };
    expect((await call('PUT', 'admin/editors', { session: editorSession }, body)).statusCode).toBe(
      401,
    );
    const granted = await call('PUT', 'admin/editors', { token: TEST_ADMIN_TOKEN }, body);
    expect(granted.statusCode).toBe(200);
    expect(
      (
        await call(
          'PUT',
          'admin/editors',
          { token: TEST_ADMIN_TOKEN },
          {
            email: 'nobody@example.com',
            isAdmin: true,
          },
        )
      ).statusCode,
    ).toBe(404);
    asEditor.session = editorSession;
    const me = await call('GET', 'auth/me', { session: editorSession });
    expect(me.json().account.isAdmin).toBe(true);
  });

  it('puts teen books with rule-made ages first in the queue, with flags', async () => {
    const response = await call('GET', 'admin/review/books?view=queue', asEditor);
    expect(response.statusCode).toBe(200);
    const list = reviewListResponseSchema.parse(response.json());
    expect(list.items.map((i) => i.title)).toEqual([
      'Glass City Nights',
      'The Tiger Who Came to Tea',
    ]);
    expect(list.items[0]?.flags).toEqual(['age-by-rule', 'teen-only']);
    expect(list.items[1]?.flags).toEqual([]);
  });

  it('refuses a request sent from another website', async () => {
    const response = await call(
      'POST',
      `admin/review/books/${ids.pic}`,
      { ...asEditor, origin: 'https://evil.example' },
      { action: 'approve' },
    );
    expect(response.statusCode).toBe(403);
  });

  it('needs a reason to hide a book', async () => {
    const response = await call('POST', `admin/review/books/${ids.teen}`, asEditor, {
      action: 'hide',
    });
    expect(response.statusCode).toBe(400);
  });

  it('hides a book from every public list, and keeps it hidden through imports', async () => {
    const hidden = await call('POST', `admin/review/books/${ids.teen}`, asEditor, {
      action: 'hide',
      reason: 'Adult romance; Open Library shelves it as young adult.',
    });
    expect(hidden.statusCode).toBe(201);
    const { item, history } = reviewResultSchema.parse(hidden.json());
    expect(item.hiddenAt).not.toBeNull();
    expect(history).toMatchObject([{ action: 'hide', reviewer: 'editor' }]);

    const slug = item.slug;
    expect((await call('GET', `books/${slug}`)).statusCode).toBe(404);
    expect((await call('GET', 'search?q=glass+city')).json().results).toEqual([]);
    const titles = (await call('GET', 'books?limit=50'))
      .json()
      .books.map((b: { title: string }) => b.title);
    expect(titles).toEqual(['The Tiger Who Came to Tea']);

    // The next import of the same book does not bring it back.
    await upsertBook(database.db, teenNovel);
    expect((await call('GET', `books/${slug}`)).statusCode).toBe(404);

    const hiddenList = reviewListResponseSchema.parse(
      (await call('GET', 'admin/review/books?view=hidden', asEditor)).json(),
    );
    expect(hiddenList.items.map((i) => i.title)).toEqual(['Glass City Nights']);
  });

  it('sets a reading age that later imports keep, and records it', async () => {
    const response = await call(
      'POST',
      `admin/review/books/${ids.pic}`,
      {
        token: TEST_ADMIN_TOKEN,
      },
      { action: 'set-age', ageFrom: 6, ageTo: 8, reason: 'Read aloud up to 8.' },
    );
    expect(response.statusCode).toBe(201);
    const { item, history } = reviewResultSchema.parse(response.json());
    expect(item).toMatchObject({ ageFrom: 6, ageTo: 8, ageSource: 'editor' });
    expect(history[0]).toMatchObject({ action: 'set-age', ageTo: 8, reviewer: 'admin token' });

    await upsertBook(database.db, picture);
    const book = (await call('GET', `books/${item.slug}`)).json();
    expect(book).toMatchObject({ ageFrom: 6, ageTo: 8, ageSource: 'editor' });
  });

  it('rejects an age outside 6 to 14 or the wrong way round', async () => {
    for (const body of [
      { action: 'set-age', ageFrom: 4, ageTo: 8 },
      { action: 'set-age', ageFrom: 10, ageTo: 8 },
    ]) {
      expect((await call('POST', `admin/review/books/${ids.pic}`, asEditor, body)).statusCode).toBe(
        400,
      );
    }
  });

  it('queues one rebuild of the recommendation lists for several reviews', async () => {
    const queue = new Queue(RECOMMENDATIONS_QUEUE, {
      connection: new Redis(redisContainer.getConnectionUrl(), { maxRetriesPerRequest: null }),
    });
    expect(await queue.getDelayedCount()).toBe(1);
    await queue.close();
  });

  it('shows reviewed books, and brings a hidden one back', async () => {
    const reviewed = reviewListResponseSchema.parse(
      (await call('GET', 'admin/review/books?view=reviewed', asEditor)).json(),
    );
    expect(reviewed.items.map((i) => i.title)).toEqual(['The Tiger Who Came to Tea']);

    const back = await call('POST', `admin/review/books/${ids.teen}`, asEditor, {
      action: 'unhide',
    });
    expect(back.statusCode).toBe(201);
    const { item, history } = reviewResultSchema.parse(back.json());
    expect(history.map((h) => h.action)).toEqual(['unhide', 'hide']);
    expect((await call('GET', `books/${item.slug}`)).statusCode).toBe(200);
  });
});
