import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertBook, type NormalizedBook } from '../src/catalog/upsert-book.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { liveOffersForIsbn } from '../src/offers/compare-queries.js';
import {
  editionIdByIsbn,
  listProviderOffers,
  upsertOffers,
  updateOffer,
  type ResolvedOffer,
} from '../src/offers/offer-queries.js';
import {
  countOutbound,
  findOutboundOffer,
  outboundReport,
  parseOutboundHash,
  pruneOutbound,
  readOutboundDay,
  saveOutboundDays,
} from '../src/offers/outbound.js';
import { startPostgres, startRedis } from '../src/testing/index.js';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const MATILDA = '9780141365466';
const GRUFFALO = '9781509804757';
const now = new Date('2026-12-12T10:00:00Z');
const today = '2026-12-12';

const book = (ref: string, isbn13: string): NormalizedBook => ({
  source: 'test',
  sourceRef: ref,
  title: ref === 'm' ? 'Matilda' : 'The Gruffalo',
  authors: ['An Author'],
  subjects: ['Juvenile fiction'],
  kind: 'fiction',
  age: { from: 6, to: 12, source: 'rule' },
  language: 'en',
  sourcePopularity: 10,
  editions: [{ sourceRef: ref, isbn13, language: 'en' }],
});

describe('sending families to a place (N7)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let redis: Redis;
  let shop = '';
  let matilda = '';
  let gruffalo = '';

  const offer = (editionId: string, extra: Partial<ResolvedOffer> = {}): ResolvedOffer => ({
    editionId,
    type: 'new',
    pricePaise: 29_900,
    depositPaise: null,
    rentalDays: null,
    condition: null,
    copies: 2,
    inStock: true,
    note: null,
    url: null,
    ...extra,
  });

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    redis = new Redis(redisContainer.getConnectionUrl());
    const { db } = database;
    await upsertBook(db, book('m', MATILDA));
    await upsertBook(db, book('g', GRUFFALO));
    matilda = must(await editionIdByIsbn(db, MATILDA));
    gruffalo = must(await editionIdByIsbn(db, GRUFFALO));
    const inserted = await db.execute<{ id: string }>(sql`
      insert into providers (slug, name, kind, source, source_ref, website, location)
      values ('kite-books', 'Kite Books', 'bookstore', 'partner', 's/kite', 'https://kite.example',
        ST_SetSRID(ST_MakePoint(79.08, 21.14), 4326)::geography)
      returning id`);
    shop = must(inserted.rows[0]).id;
  });

  afterAll(async () => {
    redis?.disconnect();
    await database?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('keeps the offer link through every write and read', async () => {
    const { db } = database;
    const link = 'https://kite.example/books/matilda';
    const [saved] = await upsertOffers(db, shop, [offer(matilda, { url: link })], 'csv', now);
    const id = must(saved).id;
    expect(must(await liveOffersForIsbn(db, MATILDA, now))[0]?.url).toBe(link);
    expect((await listProviderOffers(db, shop, { page: 1 })).offers[0]?.url).toBe(link);

    // A new link alone is a change the place made.
    const later = new Date(now.getTime() + 60_000);
    const [again] = await upsertOffers(
      db,
      shop,
      [offer(matilda, { url: `${link}-2` })],
      'csv',
      later,
    );
    expect(again?.changed).toBe(true);

    expect(await updateOffer(db, shop, id, { url: null }, later)).toBe(true);
    expect(must(await findOutboundOffer(db, id, later)).url).toBeNull();
  });

  it('finds an offer with its place, and says when it is no longer listed', async () => {
    const { db } = database;
    const [saved] = await upsertOffers(db, shop, [offer(gruffalo)], 'portal', now);
    const id = must(saved).id;
    const found = must(await findOutboundOffer(db, id, now));
    expect(found).toMatchObject({
      providerId: shop,
      editionId: gruffalo,
      workSlug: expect.any(String),
      live: true,
      provider: { slug: 'kite-books', website: 'https://kite.example' },
    });
    expect(found.provider.lat).toBeCloseTo(21.14, 5);

    // 31 days without a confirmation: not shown by N6, so not live here either.
    const later = new Date(now.getTime() + 31 * 86_400_000);
    expect(must(await findOutboundOffer(db, id, later)).live).toBe(false);
    await db.execute(sql`update offers set in_stock = false where id = ${id}`);
    expect(must(await findOutboundOffer(db, id, now)).live).toBe(false);
    expect(await findOutboundOffer(db, '00000000-0000-4000-8000-000000000000', now)).toBeNull();
  });

  it('counts day totals in Redis and copies them without double counting', async () => {
    const { db } = database;
    for (let i = 0; i < 3; i++)
      await countOutbound(
        redis,
        { providerId: shop, editionId: matilda, action: 'directions' },
        now,
      );
    await countOutbound(redis, { providerId: shop, editionId: gruffalo, action: 'website' }, now);

    const day = await readOutboundDay(redis, today);
    expect(day).toHaveLength(2);
    expect(await saveOutboundDays(db, day)).toBe(2);
    expect(await saveOutboundDays(db, day)).toBe(2); // copying again changes nothing

    const report = await outboundReport(db, shop, 30, now);
    expect(report).toMatchObject({ days: 30, directions: 3, website: 1 });
    expect(report.books.map((b) => [b.title, b.clicks])).toEqual([
      ['Matilda', 3],
      ['The Gruffalo', 1],
    ]);

    // A count never goes down if Redis lost the day.
    await saveOutboundDays(db, [{ ...must(day[0]), clicks: 1 }]);
    expect((await outboundReport(db, shop, 30, now)).directions).toBe(3);
  });

  it('drops rows for deleted places and skips malformed fields', async () => {
    const gone = '00000000-0000-4000-8000-000000000001';
    expect(
      await saveOutboundDays(database.db, [
        { day: today, providerId: gone, editionId: matilda, action: 'website', clicks: 1 },
      ]),
    ).toBe(0);
    expect(
      parseOutboundHash(today, {
        [`${shop}|${matilda}|website`]: '2',
        [`${shop}|${matilda}|buy`]: '1',
        'not|a|field': '5',
        [`${shop}|${matilda}|directions`]: 'x',
      }),
    ).toEqual([{ day: today, providerId: shop, editionId: matilda, action: 'website', clicks: 2 }]);
  });

  it('prunes old days', async () => {
    await database.db.execute(sql`insert into outbound_daily
      values (current_date - 401, ${shop}, ${matilda}, 'website', 4)`);
    expect(await pruneOutbound(database.db)).toBe(1);
  });
});
