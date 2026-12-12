import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertBook, type NormalizedBook } from '../src/catalog/upsert-book.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { liveOffersForIsbn } from '../src/offers/compare-queries.js';
import { editionIdByIsbn, upsertOffers, type ResolvedOffer } from '../src/offers/offer-queries.js';
import { upsertProviders } from '../src/providers/provider-queries.js';
import { startPostgres } from '../src/testing/index.js';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const MATILDA = '9780141365466';
const now = new Date();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

const book = (ref: string, isbn13: string): NormalizedBook => ({
  source: 'test',
  sourceRef: ref,
  title: `Book ${ref}`,
  authors: ['An Author'],
  subjects: ['Juvenile fiction'],
  kind: 'fiction',
  age: { from: 8, to: 12, source: 'rule' },
  language: 'en',
  sourcePopularity: 10,
  editions: [{ sourceRef: ref, isbn13, language: 'en' }],
});

describe('live offers for comparing', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  const place: Record<string, string> = {};
  let edition = '';

  const offer = (extra: Partial<ResolvedOffer> = {}): ResolvedOffer => ({
    editionId: edition,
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
    postgres = await startPostgres();
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    const { db } = database;
    await upsertBook(db, book('m', MATILDA));
    edition = must(await editionIdByIsbn(db, MATILDA));

    const base = {
      source: 'osm',
      kind: 'bookstore' as const,
      address: null,
      area: 'Dharampeth',
      city: 'Nagpur',
      state: 'Maharashtra',
      pincode: null,
      phone: null,
      website: null,
      openingHours: null,
      sourceUpdatedAt: null,
    };
    await upsertProviders(
      db,
      ['Open Shop', 'Hidden Shop', 'Old News', 'Sold Out'].map((name, i) => ({
        ...base,
        sourceRef: `node/${i}`,
        name,
        lat: 21.14 + i / 1000,
        lng: 79.065,
      })),
      now,
    );
    await db.execute(sql`
      insert into providers (slug, name, kind, source, source_ref, website)
      values ('kite-online', 'Kite Online', 'online-new', 'partner', 's/kite', 'https://kite.example')`);
    const rows = await db.execute<{ id: string; name: string }>(
      sql`select id, name from providers`,
    );
    for (const r of rows.rows) place[r.name] = r.id;
    await db.execute(sql`update providers set hidden = true where name = 'Hidden Shop'`);

    const save = (name: string, extra: Partial<ResolvedOffer> = {}, at = now) =>
      upsertOffers(db, must(place[name], name), [offer(extra)], 'portal', at);
    await save('Open Shop');
    await save('Hidden Shop');
    await save('Old News', {}, daysAgo(31));
    await save('Sold Out', { inStock: false });
    await save('Kite Online', { pricePaise: 25_000 });
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('lists only offers a family may see, with the place and its point', async () => {
    const live = must(await liveOffersForIsbn(database.db, MATILDA, now));
    expect(live.map((o) => o.provider.name).sort()).toEqual(['Kite Online', 'Open Shop']);
    const shop = must(live.find((o) => o.provider.name === 'Open Shop'));
    expect(shop).toMatchObject({
      type: 'new',
      pricePaise: 29_900,
      source: 'portal',
      provider: { kind: 'bookstore', area: 'Dharampeth', city: 'Nagpur' },
    });
    expect(shop.provider.lat).toBeCloseTo(21.14, 5);
    expect(shop.provider.lng).toBeCloseTo(79.065, 5);
    expect(must(live.find((o) => o.provider.kind === 'online-new')).provider).toMatchObject({
      lat: null,
      lng: null,
      website: 'https://kite.example',
    });
  });

  it('answers null for an unknown ISBN and nothing for a book an editor hid', async () => {
    expect(await liveOffersForIsbn(database.db, '9780000000002', now)).toBeNull();
    await database.db.execute(sql`update works set hidden_at = now()`);
    expect(await liveOffersForIsbn(database.db, MATILDA, now)).toEqual([]);
    await database.db.execute(sql`update works set hidden_at = null`);
  });
});
