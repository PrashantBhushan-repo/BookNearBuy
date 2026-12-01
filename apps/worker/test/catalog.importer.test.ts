import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createDatabase,
  createMemoryStorage,
  importRuns,
  runMigrations,
  type Database,
} from '@booknearbuy/server';
import { startPostgres } from '@booknearbuy/server/testing';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Queue } from 'bullmq';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CatalogImporter } from '../src/catalog/catalog.importer.js';
import { OpenLibraryClient } from '../src/catalog/open-library.client.js';

/** Collects queued jobs instead of sending them to Redis. */
function fakeQueue() {
  const jobs: { name: string; data: unknown }[] = [];
  const queue = {
    addBulk: async (items: { name: string; data: unknown }[]) => {
      jobs.push(...items.map(({ name, data }) => ({ name, data })));
      return [];
    },
  };
  return { jobs, queue: queue as unknown as Queue };
}

/** A tiny stand-in for Open Library, so tests never call the real site. */
function startFakeOpenLibrary(
  cover: Buffer,
): Promise<{ server: Server; url: string; requests: string[] }> {
  const requests: string[] = [];
  const routes: Record<string, unknown> = {
    '/isbn/9780143333623.json': {
      key: '/books/OL26M',
      publishers: ['Puffin India'],
      publish_date: '2015',
      languages: [{ key: '/languages/eng' }],
      covers: [7],
      works: [{ key: '/works/OL5W' }],
    },
    '/works/OL5W.json': {
      key: '/works/OL5W',
      title: "Grandma's Bag of Stories",
      subjects: ["Children's stories"],
      authors: [{ author: { key: '/authors/OL1A' } }],
    },
    '/authors/OL1A.json': { name: 'Sudha Murty' },
  };
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    requests.push(`${path} UA=${req.headers['user-agent']}`);
    if (path === '/search.json') {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          numFound: 2,
          docs: [
            {
              key: '/works/OL45883W',
              title: 'Matilda',
              author_name: ['Roald Dahl'],
              subject: ['Juvenile fiction', 'Schools'],
              readinglog_count: 900,
              editions: {
                docs: [
                  { key: '/books/OL1M', isbn: ['9780141365466'], language: ['eng'], cover_i: 7 },
                ],
              },
            },
            { key: '/works/OL1W', title: 'Database Internals', subject: ['Databases'] },
          ],
        }),
      );
    } else if (path === '/b/id/7-L.jpg') {
      res.setHeader('content-type', 'image/jpeg');
      res.end(cover);
    } else if (routes[path]) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(routes[path]));
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        server,
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        requests,
      }),
    ),
  );
}

describe('CatalogImporter', () => {
  let container: StartedPostgreSqlContainer;
  let database: Database;
  let fake: Awaited<ReturnType<typeof startFakeOpenLibrary>>;
  const storage = createMemoryStorage();
  const catalog = fakeQueue();
  const coversQueue = fakeQueue();
  let importer: CatalogImporter;

  const newRun = async (jobsTotal: number) => {
    const [run] = await database.db
      .insert(importRuns)
      .values({ kind: 'seed', label: 'test', jobsTotal })
      .returning();
    if (!run) throw new Error('no run');
    return run.id;
  };
  const runRow = async (id: string) =>
    (await database.pool.query('select * from import_runs where id = $1', [id])).rows[0];

  beforeAll(async () => {
    container = await startPostgres();
    await runMigrations(container.getConnectionUri());
    database = createDatabase(container.getConnectionUri());
    const cover = await sharp({
      create: { width: 300, height: 450, channels: 3, background: '#6b2a22' },
    })
      .jpeg()
      .toBuffer();
    fake = await startFakeOpenLibrary(cover);
    const client = new OpenLibraryClient({
      baseUrl: fake.url,
      coversUrl: fake.url,
      userAgent: 'BookNearBuy-test',
      minIntervalMs: 0,
    });
    importer = new CatalogImporter(
      database,
      storage,
      client,
      client,
      catalog.queue,
      coversQueue.queue,
    );
  });

  afterAll(async () => {
    fake?.server.close();
    await database?.close();
    await container?.stop();
  });

  it('imports a search page: keeps the children’s book, skips the other, queues its cover', async () => {
    const runId = await newRun(1);

    const summary = await importer.seedPage({
      runId,
      query: 'subject:"juvenile fiction"',
      page: 1,
    });

    expect(summary).toEqual({ seen: 2, added: 1, updated: 0, skipped: 1, failed: 0 });
    expect(await runRow(runId)).toMatchObject({ status: 'done', added: 1, skipped: 1 });
    expect(coversQueue.jobs).toHaveLength(1);
    expect(storage.keys()).toEqual([
      `raw/open-library/search/${runId}/subject-juvenile-fiction-p1.json`,
    ]);
    expect(fake.requests[0]).toContain('UA=BookNearBuy-test');
  });

  it('copies the cover into storage in three sizes', async () => {
    const { coverId } = coversQueue.jobs[0]?.data as { coverId: string };

    expect(await importer.fetchCover({ coverId })).toBe('stored');

    const { rows } = await database.pool.query('select * from covers where id = $1', [coverId]);
    expect(rows[0]).toMatchObject({ status: 'stored', width: 300, height: 450 });
    const prefix = rows[0].storage_prefix as string;
    expect(storage.keys()).toEqual(
      expect.arrayContaining([
        `${prefix}/thumb.webp`,
        `${prefix}/card.webp`,
        `${prefix}/large.webp`,
      ]),
    );
  });

  it('imports a CSV: saves full rows and queues lookups for ISBN-only rows', async () => {
    const runId = await newRun(1);
    // One full row (an NCERT textbook) and one row with only an ISBN to look up.
    await storage.put(
      'imports/test.csv',
      'source_ref,source,title,language,school_class,isbn13\nfecu1,ncert,Curiosity,English,6,\n,,,,,9780143333623\n',
      'text/csv',
    );

    const summary = await importer.importCsv({ runId, objectKey: 'imports/test.csv' });

    expect(summary).toMatchObject({ seen: 2, added: 1, failed: 0 });
    expect(catalog.jobs).toEqual([
      { name: 'enrich-isbn', data: { runId, isbn13: '9780143333623' } },
    ]);
    // The lookup is still pending, so the run must not be finished yet.
    expect(await runRow(runId)).toMatchObject({ status: 'running', jobs_total: 2, jobs_done: 1 });

    await importer.enrichIsbn({ runId, isbn13: '9780143333623' });
    expect(await runRow(runId)).toMatchObject({ status: 'done', added: 2 });
    const { rows } = await database.pool.query(
      `select w.title, a.name from works w join work_authors wa on wa.work_id = w.id
       join authors a on a.id = wa.author_id where w.source_ref = '/works/OL5W'`,
    );
    expect(rows).toEqual([{ title: "Grandma's Bag of Stories", name: 'Sudha Murty' }]);
  });

  it('reprocesses a saved answer with current rules and removes books that no longer qualify', async () => {
    const runId = await newRun(1);
    const rawKey = `raw/open-library/search/${runId}/test-p1.json`;
    // The same Matilda record, now carrying a topic that rules it out for children.
    await storage.put(
      rawKey,
      JSON.stringify({
        numFound: 1,
        docs: [
          {
            key: '/works/OL45883W',
            title: 'Matilda',
            subject: ['Juvenile fiction', 'Sexual abuse'],
          },
        ],
      }),
      'application/json',
    );

    const summary = await importer.reprocessRaw({ runId, rawKey });

    expect(summary).toMatchObject({ seen: 1, skipped: 1, added: 0 });
    const { rows } = await database.pool.query(
      "select count(*)::int as n from works where source_ref = '/works/OL45883W'",
    );
    expect(rows[0].n).toBe(0);
    expect(await runRow(runId)).toMatchObject({ status: 'done' });
  });

  it('marks a cover missing when the source has none', async () => {
    const { rows } = await database.pool.query(
      `insert into covers (edition_id, source_url)
       select id, $1 from editions where isbn13 = '9780143333623'
       on conflict (edition_id) do update set source_url = excluded.source_url, status = 'pending'
       returning id`,
      [`${fake.url}/b/id/404-L.jpg`],
    );
    expect(await importer.fetchCover({ coverId: rows[0].id })).toBe('missing');
  });
});
