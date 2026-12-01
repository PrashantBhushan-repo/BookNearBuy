import 'reflect-metadata';
import {
  apiEnvSchema,
  createDatabase,
  createMemoryStorage,
  loadEnv,
  markCoverStored,
  planSeed,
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
  bookDetailSchema,
  bookListResponseSchema,
  CATALOG_QUEUE,
  editionLookupResponseSchema,
  importRunSchema,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

const auth = { authorization: `Bearer ${TEST_ADMIN_TOKEN}` };

describe('catalogue and admin routes', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let catalogQueue: Queue;
  const storage = createMemoryStorage();
  let matildaEditionId: string;

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());

    const matilda = await upsertBook(database.db, {
      source: 'open-library',
      sourceRef: '/works/OL45883W',
      title: 'Matilda',
      authors: ['Roald Dahl'],
      subjects: ['Juvenile fiction'],
      kind: 'fiction',
      age: { from: 7, to: 11, source: 'rule' },
      language: 'en',
      sourcePopularity: 900,
      editions: [
        {
          sourceRef: '/books/OL1M',
          isbn13: '9780141365466',
          publisher: 'Puffin',
          language: 'en',
          coverSourceUrl: 'https://covers.example/1.jpg',
        },
      ],
    });
    const { rows } = await database.pool.query<{ id: string; edition_id: string }>(
      'select id, edition_id from covers',
    );
    const [cover] = rows;
    const [coverId] = matilda.pendingCoverIds;
    if (!cover || !coverId) throw new Error('Matilda should have a pending cover');
    matildaEditionId = cover.edition_id;
    await storage.put(
      `covers/${matildaEditionId}/card.webp`,
      Buffer.from('webp-bytes'),
      'image/webp',
    );
    await markCoverStored(database.db, coverId, {
      storagePrefix: `covers/${matildaEditionId}`,
      width: 320,
      height: 480,
      blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
    });
    await upsertBook(database.db, {
      source: 'ncert',
      sourceRef: 'fegp1',
      title: 'Ganita Prakash',
      authors: [],
      subjects: [],
      kind: 'textbook',
      age: { from: 11, to: 12, source: 'class' },
      language: 'en',
      schoolClass: 6,
      editions: [{ sourceRef: 'fegp1', language: 'en' }],
    });

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    catalogQueue = new Queue(CATALOG_QUEUE, { connection: { url: redis.getConnectionUrl() } });
  });

  afterAll(async () => {
    await catalogQueue?.close();
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  const get = (url: string, headers = {}) => app.inject({ method: 'GET', url, headers });

  describe('GET /api/v1/books', () => {
    it('lists books with authors and stored covers, most-read first', async () => {
      const response = await get('/api/v1/books');

      expect(response.statusCode).toBe(200);
      const { books } = bookListResponseSchema.parse(response.json());
      expect(books.map((b) => b.title)).toEqual(['Matilda', 'Ganita Prakash']);
      expect(books[0]).toMatchObject({
        authors: ['Roald Dahl'],
        cover: { card: `/covers/${matildaEditionId}/card.webp`, width: 320 },
      });
      expect(books[1]?.cover).toBeNull();
    });

    it('filters by a child’s age and by school class', async () => {
      const forEight = bookListResponseSchema.parse((await get('/api/v1/books?age=8')).json());
      expect(forEight.books.map((b) => b.title)).toEqual(['Matilda']);

      const classSix = bookListResponseSchema.parse(
        (await get('/api/v1/books?schoolClass=6')).json(),
      );
      expect(classSix.books.map((b) => b.title)).toEqual(['Ganita Prakash']);
    });

    it('answers 400 with the field name for an age outside 6 to 14', async () => {
      const response = await get('/api/v1/books?age=20');
      expect(response.statusCode).toBe(400);
      expect(response.json().problems[0].field).toBe('age');
    });
  });

  describe('GET /api/v1/books/:slug', () => {
    it('returns the book with editions and freshness', async () => {
      const response = await get('/api/v1/books/matilda-ol45883w');

      expect(response.statusCode).toBe(200);
      const book = bookDetailSchema.parse(response.json());
      expect(book).toMatchObject({ title: 'Matilda', ageFrom: 7, ageTo: 11, ageSource: 'rule' });
      expect(book.editions[0]).toMatchObject({ isbn13: '9780141365466', publisher: 'Puffin' });
    });

    it('answers 404 for an unknown book and 400 for a malformed id', async () => {
      expect((await get('/api/v1/books/no-such-book')).statusCode).toBe(404);
      expect((await get('/api/v1/books/Not%20A%20Slug')).statusCode).toBe(400);
    });
  });

  describe('GET /api/v1/editions/:isbn', () => {
    it('finds an edition by ISBN written with hyphens', async () => {
      const response = await get('/api/v1/editions/978-0-14-136546-6');

      expect(response.statusCode).toBe(200);
      expect(editionLookupResponseSchema.parse(response.json()).book.slug).toBe('matilda-ol45883w');
    });

    it('answers 404 for an unknown ISBN and 400 for an invalid one', async () => {
      expect((await get('/api/v1/editions/9780143333623')).statusCode).toBe(404);
      expect((await get('/api/v1/editions/9780143333624')).statusCode).toBe(400);
    });
  });

  describe('GET /api/v1/covers/:editionId/:file', () => {
    it('serves the stored image with cache headers', async () => {
      const response = await get(`/api/v1/covers/${matildaEditionId}/card.webp`);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/webp');
      expect(response.headers['cache-control']).toContain('max-age=86400');
      expect(response.body).toBe('webp-bytes');
    });

    it('answers 404 when a size is not stored and 400 for an unknown size', async () => {
      expect((await get(`/api/v1/covers/${matildaEditionId}/large.webp`)).statusCode).toBe(404);
      expect((await get(`/api/v1/covers/${matildaEditionId}/huge.webp`)).statusCode).toBe(400);
    });
  });

  describe('admin routes', () => {
    it('refuse requests without the right token', async () => {
      expect((await get('/api/v1/admin/catalog/imports')).statusCode).toBe(401);
      expect(
        (await get('/api/v1/admin/catalog/imports', { authorization: 'Bearer wrong' })).statusCode,
      ).toBe(401);
    });

    it('start a seed: one queued job per search page', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/catalog/seed',
        headers: auth,
        payload: { target: 500 },
      });

      expect(response.statusCode).toBe(202);
      const run = importRunSchema.parse(response.json());
      expect(run).toMatchObject({
        kind: 'seed',
        status: 'running',
        jobsTotal: planSeed(500).length,
      });
      const queued = await catalogQueue.getJobs(['waiting']);
      expect(queued.filter((j) => j.data.runId === run.id)).toHaveLength(run.jobsTotal);
      expect(queued[0]?.opts.attempts).toBe(5);
    });

    it('accept a CSV upload: the file goes to storage, the job carries its key', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/catalog/csv?label=NCERT%20textbooks',
        headers: { ...auth, 'content-type': 'text/csv' },
        payload: 'source,source_ref,title,language\nncert,fecu1,Curiosity,English\n',
      });

      expect(response.statusCode).toBe(202);
      expect(importRunSchema.parse(response.json())).toMatchObject({
        kind: 'csv',
        label: 'NCERT textbooks',
      });
      expect(storage.keys().some((key) => key.startsWith('imports/') && key.endsWith('.csv'))).toBe(
        true,
      );
    });

    it('queue ISBN lookups and report the invalid ones', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/catalog/isbns',
        headers: auth,
        payload: { isbns: ['978-0-14-333362-3', 'not-an-isbn'] },
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ run: { jobsTotal: 1 }, invalid: ['not-an-isbn'] });
    });

    it('queue one reprocess job per saved Open Library page', async () => {
      await database.pool.query(
        "update works set raw_key = 'raw/open-library/search/x/p1.json' where source = 'open-library'",
      );
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/catalog/reprocess',
        headers: auth,
      });

      expect(response.statusCode).toBe(202);
      expect(importRunSchema.parse(response.json())).toMatchObject({
        kind: 'reprocess',
        jobsTotal: 1,
      });
    });

    it('list import runs and show one', async () => {
      const list = await get('/api/v1/admin/catalog/imports', auth);
      expect(list.statusCode).toBe(200);
      const runs = list.json().runs as { id: string }[];
      expect(runs).toHaveLength(4);

      expect((await get(`/api/v1/admin/catalog/imports/${runs[0]?.id}`, auth)).statusCode).toBe(
        200,
      );
      expect(
        (await get('/api/v1/admin/catalog/imports/00000000-0000-4000-8000-000000000000', auth))
          .statusCode,
      ).toBe(404);
    });

    it('show failed jobs per queue, and refuse unknown queues', async () => {
      const response = await get('/api/v1/admin/queues/catalog/failed', auth);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ jobs: [] });

      expect((await get('/api/v1/admin/queues/everything/failed', auth)).statusCode).toBe(400);
      const retry = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/queues/catalog/failed/nope/retry',
        headers: auth,
      });
      expect(retry.statusCode).toBe(404);
    });
  });
});
