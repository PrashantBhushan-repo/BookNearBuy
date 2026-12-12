import {
  createDatabase,
  createSync,
  getSync,
  listProviderOffers,
  runMigrations,
  upsertBook,
  upsertOffers,
  upsertProviders,
  type Database,
} from '@booknearbuy/server';
import { startPostgres } from '@booknearbuy/server/testing';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedError } from '../src/sync/feed-client.js';
import { SyncRunner } from '../src/sync/sync.runner.js';

const MATILDA = '9780141365466';
const WIMPY = '9780810994553';
const TOOK = '9780544551534';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const book = (ref: string, title: string, isbn13: string) => ({
  source: 'test',
  sourceRef: ref,
  title,
  authors: ['An Author'],
  subjects: ['Juvenile fiction'],
  kind: 'fiction' as const,
  age: { from: 8, to: 12, source: 'rule' as const },
  language: 'en',
  sourcePopularity: 10,
  editions: [{ sourceRef: ref, isbn13, language: 'en' }],
});

describe('scheduled sync of a partner feed', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  let server: Server;
  let base = '';
  let runner: SyncRunner;
  let libraryId = '';
  /** What the fake library serves; tests change it between runs. */
  let holdings: unknown[] = [];
  let status = 200;
  const lookedUp: string[] = [];

  const borrowOffers = async () =>
    (await listProviderOffers(database.db, libraryId, { page: 1 })).offers;

  beforeAll(async () => {
    postgres = await startPostgres();
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    const { db } = database;
    await upsertBook(db, book('m', 'Matilda', MATILDA));
    await upsertBook(db, book('w', 'Diary of a Wimpy Kid', WIMPY));
    await upsertProviders(
      db,
      [
        {
          source: 'osm',
          sourceRef: 'node/9',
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
    libraryId = must(
      (await database.pool.query<{ id: string }>('select id from providers')).rows[0],
    ).id;

    server = createServer((req, res) => {
      if (status !== 200) return res.writeHead(status).end();
      const text = JSON.stringify(
        req.url?.includes('page=2')
          ? { holdings: holdings.slice(1), nextPage: null }
          : { holdings: holdings.slice(0, 1), nextPage: `${base}/holdings?page=2` },
      );
      const etag = `"${createHash('sha1').update(JSON.stringify(holdings)).digest('hex')}"`;
      if (req.headers['if-none-match'] === etag) return res.writeHead(304).end();
      res.writeHead(200, { 'content-type': 'application/json', etag });
      res.end(text);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const catalog = {
      getJob: async () => undefined,
      addBulk: async (items: { data: { isbn13: string } }[]) => {
        lookedUp.push(...items.map((i) => i.data.isbn13));
        return [];
      },
    } as unknown as Queue;
    runner = new SyncRunner(database, catalog, { userAgent: 'test', allowPrivate: true });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await database?.close();
    await postgres?.stop();
  });

  let syncId = '';
  const sync = async () => must(await getSync(database.db, syncId), 'sync');

  it('reads every page of a library catalogue into free borrow offers', async () => {
    const slug = must(
      (await database.pool.query<{ slug: string }>('select slug from providers')).rows[0],
    ).slug;
    syncId = (
      await createSync(database.db, {
        placeSlug: slug,
        format: 'library-holdings',
        url: `${base}/holdings`,
        intervalMinutes: 60,
      })
    ).id;
    holdings = [
      { isbn: MATILDA, copies: 3, available: 2, loanDays: 14 },
      { isbn: WIMPY, copies: 1, available: 0 },
      { isbn: TOOK, copies: 1, available: 1 },
    ];
    expect(await runner.run(syncId)).toBe('ok');
    expect((await sync()).counts).toEqual({
      seen: 3,
      added: 2,
      updated: 0,
      markedOut: 0,
      waiting: 1,
      failed: 0,
    });
    expect(lookedUp).toEqual([TOOK]);
    expect(await borrowOffers()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ isbn13: MATILDA, type: 'borrow', pricePaise: 0, copies: 2 }),
        expect.objectContaining({ isbn13: WIMPY, inStock: false, source: 'sync' }),
      ]),
    );
  });

  it('an unchanged feed answers 304 and its offers are confirmed, not rewritten', async () => {
    const before = must((await borrowOffers()).find((o) => o.isbn13 === MATILDA));
    expect(await runner.run(syncId)).toBe('not-modified');
    const after = must((await borrowOffers()).find((o) => o.isbn13 === MATILDA));
    expect(after.sourceUpdatedAt).toBe(before.sourceUpdatedAt);
    expect(after.lastVerifiedAt > before.lastVerifiedAt).toBe(true);
    expect((await sync()).lastStatus).toBe('not-modified');
  });

  it('marks books the feed stopped listing out of stock, never what the place typed in', async () => {
    const wimpy = must((await borrowOffers()).find((o) => o.isbn13 === WIMPY));
    // The library also typed in a used copy of Matilda for sale through the portal.
    const matildaEdition = must(
      (
        await database.pool.query<{ id: string }>('select id from editions where isbn13 = $1', [
          MATILDA,
        ])
      ).rows[0],
    ).id;
    await upsertOffers(
      database.db,
      libraryId,
      [
        {
          editionId: matildaEdition,
          type: 'used',
          pricePaise: 5_000,
          depositPaise: null,
          rentalDays: null,
          condition: 'fair',
          copies: 1,
          inStock: true,
          note: 'Book sale',
          url: null,
        },
      ],
      'portal',
      new Date(Date.now() - 60_000),
    );
    // Wimpy Kid comes back on the shelf in one copy; Matilda is gone from the catalogue.
    holdings = [{ isbn: WIMPY, copies: 1, available: 1 }];
    expect(wimpy.inStock).toBe(false);
    expect(await runner.run(syncId)).toBe('ok');
    expect((await sync()).counts).toMatchObject({ updated: 1, markedOut: 1, failed: 0 });
    const offers = await borrowOffers();
    expect(offers.find((o) => o.isbn13 === WIMPY && o.type === 'borrow')?.inStock).toBe(true);
    expect(offers.find((o) => o.isbn13 === MATILDA && o.type === 'borrow')?.inStock).toBe(false);
    expect(offers.find((o) => o.type === 'used')).toMatchObject({
      inStock: true,
      source: 'portal',
    });
  });

  it('an item it cannot use blocks "no longer listed"', async () => {
    holdings = [
      { isbn: 'broken', copies: 'many' },
      { isbn: MATILDA, copies: 1, available: 1 },
    ];
    expect(await runner.run(syncId)).toBe('ok');
    expect((await sync()).counts).toMatchObject({ failed: 1, markedOut: 0 });
    expect((await borrowOffers()).find((o) => o.isbn13 === WIMPY)?.inStock).toBe(true);
  });

  it('records a feed that is gone, and lets BullMQ retry a busy one', async () => {
    status = 404;
    expect(await runner.run(syncId)).toBe('failed');
    expect(await sync()).toMatchObject({
      lastStatus: 'failed',
      lastError: expect.stringMatching(/404/),
    });
    status = 503;
    await expect(runner.run(syncId)).rejects.toBeInstanceOf(FeedError);
    status = 200;
  });
});
