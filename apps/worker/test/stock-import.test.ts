import {
  createAccount,
  createDatabase,
  createMemoryStorage,
  createStockImport,
  editionIdByIsbn,
  getStockImport,
  listProviderOffers,
  runMigrations,
  upsertBook,
  upsertOffers,
  upsertProviders,
  type Database,
  type NormalizedBook,
} from '@booknearbuy/server';
import { startPostgres } from '@booknearbuy/server/testing';
import { ENRICH_ISBN_JOB } from '@booknearbuy/shared';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockImporter } from '../src/offers/stock.importer.js';

const MATILDA = '9780141365466';
const WIMPY = '9780810994553';
const UNKNOWN = '9780000000002';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const book = (ref: string, title: string, isbn13: string): NormalizedBook => ({
  source: 'test',
  sourceRef: ref,
  title,
  authors: ['An Author'],
  subjects: ['Juvenile fiction'],
  kind: 'fiction',
  age: { from: 8, to: 12, source: 'rule' },
  language: 'en',
  sourcePopularity: 10,
  editions: [{ sourceRef: ref, isbn13, language: 'en' }],
});

/** Just enough of a BullMQ queue: remembers jobs, and their state by id. */
function fakeQueue() {
  const jobs: { name: string; data: unknown; id?: string }[] = [];
  const states = new Map<string, string>();
  const queue = {
    getJob: async (id: string) =>
      states.has(id) ? { getState: async () => states.get(id) } : undefined,
    addBulk: async (items: { name: string; data: unknown; opts?: { jobId?: string } }[]) => {
      for (const item of items) {
        jobs.push({ name: item.name, data: item.data, id: item.opts?.jobId });
        if (item.opts?.jobId) states.set(item.opts.jobId, 'waiting');
      }
      return [];
    },
  };
  return { jobs, states, queue: queue as unknown as Queue };
}

describe('stock file imports', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  const storage = createMemoryStorage();
  const catalog = fakeQueue();
  let importer: StockImporter;
  let shopId: string;
  let accountId: string;
  let n = 0;

  const upload = async (body: string, fullStock = false) => {
    n += 1;
    const objectKey = `stock/test-${n}.csv`;
    await storage.put(objectKey, body, 'text/csv');
    const created = await createStockImport(database.db, {
      providerId: shopId,
      accountId,
      fileName: `stock-${n}.csv`,
      fileType: 'csv',
      objectKey,
      fullStock,
    });
    await importer.importStock({ importId: created.id });
    return must(await getStockImport(database.db, created.id), 'import');
  };
  const offers = async () => (await listProviderOffers(database.db, shopId, { page: 1 })).offers;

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
    const { rows } = await database.pool.query<{ id: string }>('select id from providers');
    shopId = must(rows[0], 'shop').id;
    accountId = must(
      await createAccount(db, { email: 'shop@example.com', passwordHash: 'x', termsVersion: 't1' }),
      'account',
    ).id;
    importer = new StockImporter(database, storage, catalog.queue);
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('saves known books with source csv and looks up unknown ISBNs once', async () => {
    const result = await upload(
      `ISBN,Price,Copies\n${MATILDA},299,4\n${WIMPY},350,0\n${UNKNOWN},199,1\nnope,10,1\n`,
    );
    expect(result).toMatchObject({
      status: 'done',
      rowsTotal: 4,
      added: 2,
      updated: 0,
      waiting: 1,
      failed: 1,
    });
    expect(result.problems.map((p) => p.row)).toEqual([4, 5]);
    expect(await offers()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ isbn13: MATILDA, pricePaise: 29_900, source: 'csv' }),
        expect.objectContaining({ isbn13: WIMPY, inStock: false }),
      ]),
    );
    expect(catalog.jobs).toEqual([
      expect.objectContaining({ name: ENRICH_ISBN_JOB, id: `portal-isbn-${UNKNOWN}` }),
    ]);

    // The same ISBN again does not queue a second lookup.
    await upload(`ISBN,Price\n${UNKNOWN},199\n`);
    expect(catalog.jobs).toHaveLength(1);
  });

  it('keeps the price date when an upload repeats the same price', async () => {
    const before = must(
      (await offers()).find((o) => o.isbn13 === MATILDA),
      'Matilda',
    );
    const result = await upload(`ISBN,Price,Copies\n${MATILDA},299,4\n`);
    expect(result).toMatchObject({ added: 0, updated: 1 });
    const after = must(
      (await offers()).find((o) => o.isbn13 === MATILDA),
      'Matilda',
    );
    expect(after.sourceUpdatedAt).toBe(before.sourceUpdatedAt);
    expect(new Date(after.lastVerifiedAt).getTime()).toBeGreaterThan(
      new Date(before.lastVerifiedAt).getTime(),
    );
  });

  it('says a lookup that already found nothing will not help', async () => {
    catalog.states.set(`portal-isbn-${UNKNOWN}`, 'completed');
    const result = await upload(`ISBN,Price\n${UNKNOWN},199\n`);
    expect(result).toMatchObject({ waiting: 0, failed: 1 });
    expect(result.problems[0]?.message).toMatch(/Not in Open Library/);
  });

  it('a full stock list with a bad row marks nothing out of stock', async () => {
    const result = await upload(`ISBN,Price\n${MATILDA},299\nnope,1\n`, true);
    expect(result).toMatchObject({ markedOut: 0, failed: 1 });
    expect(result.note).toMatch(/left as they were/);
    expect((await offers()).find((o) => o.isbn13 === WIMPY)?.inStock).toBe(false);
  });

  it('a clean full stock list marks the books it leaves out as out of stock', async () => {
    const wimpy = must(await editionIdByIsbn(database.db, WIMPY), 'Wimpy');
    await upsertOffers(
      database.db,
      shopId,
      [
        {
          editionId: wimpy,
          type: 'used',
          pricePaise: 12_000,
          depositPaise: null,
          rentalDays: null,
          condition: 'good',
          copies: 1,
          inStock: true,
          note: null,
          url: null,
        },
      ],
      'portal',
      new Date(Date.now() - 60_000),
    );
    const result = await upload(`ISBN,Price\n${MATILDA},299\n`, true);
    expect(result).toMatchObject({ status: 'done', markedOut: 1, note: null });
    const used = (await offers()).find((o) => o.isbn13 === WIMPY && o.type === 'used');
    expect(used).toMatchObject({ inStock: false, source: 'csv' });
    expect((await offers()).find((o) => o.isbn13 === MATILDA)?.inStock).toBe(true);
  });

  it('records a file it cannot read as failed, with the reason', async () => {
    const result = await upload('Title,Price\nMatilda,299\n');
    expect(result).toMatchObject({ status: 'failed', rowsTotal: 0 });
    expect(result.note).toMatch(/ISBN/);
  });
});
