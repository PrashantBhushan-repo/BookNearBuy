import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../src/auth/accounts.js';
import { upsertBook, type NormalizedBook } from '../src/catalog/upsert-book.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  confirmOffers,
  deleteOffer,
  editionIdByIsbn,
  getOffer,
  listProviderOffers,
  updateOffer,
  upsertOffers,
  type ResolvedOffer,
} from '../src/offers/offer-queries.js';
import {
  ClaimError,
  accountClaims,
  createClaim,
  decideClaim,
  isProviderMember,
  listClaims,
  managedPlaces,
  searchPlacesByName,
} from '../src/offers/portal-queries.js';
import { upsertPincodes, upsertProviders } from '../src/providers/provider-queries.js';
import { startPostgres } from '../src/testing/index.js';

/** A value the test expects to exist; fails the test with a clear message if it does not. */
function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const MATILDA_ISBN = '9780141365466';
const WONDER_ISBN = '9780552565974';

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

describe('offers and the shop portal', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  let shopId: string;
  let otherShopId: string;
  let ownerId: string;
  let strangerId: string;
  let matilda: string;
  let wonder: string;

  const offer = (editionId: string, extra: Partial<ResolvedOffer> = {}): ResolvedOffer => ({
    editionId,
    type: 'new',
    pricePaise: 29_900,
    depositPaise: null,
    rentalDays: null,
    condition: null,
    copies: 3,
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

    await upsertBook(db, book('m', 'Matilda', MATILDA_ISBN));
    await upsertBook(db, book('w', 'Wonder', WONDER_ISBN));
    matilda = must(await editionIdByIsbn(db, MATILDA_ISBN), 'Matilda');
    wonder = must(await editionIdByIsbn(db, WONDER_ISBN), 'Wonder');

    await upsertPincodes(db, [
      {
        pincode: '440010',
        place: 'Dharampeth',
        district: 'Nagpur',
        state: 'Maharashtra',
        lat: 21.139,
        lng: 79.064,
      },
    ]);
    const base = {
      source: 'osm',
      kind: 'bookstore' as const,
      address: null,
      area: null,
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
      [
        { ...base, sourceRef: 'node/1', name: 'Ruled Margin Books', lat: 21.14, lng: 79.065 },
        { ...base, sourceRef: 'node/2', name: 'Margin Notes Library', lat: 21.2, lng: 79.1 },
      ],
      new Date(),
    );
    const ids = await db.execute<{ id: string; name: string }>(
      sql`select id, name from providers order by name desc`,
    );
    shopId = must(ids.rows.find((r) => r.name === 'Ruled Margin Books')).id;
    otherShopId = must(ids.rows.find((r) => r.name === 'Margin Notes Library')).id;

    const account = (email: string) =>
      createAccount(db, { email, passwordHash: 'x', termsVersion: 't1' }).then(
        (a) => must(a, email).id,
      );
    ownerId = await account('owner@example.com');
    strangerId = await account('stranger@example.com');
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('saves an offer once per place, edition and type, and moves its dates honestly', async () => {
    const { db } = database;
    const monday = new Date('2026-12-07T10:00:00Z');
    const first = must((await upsertOffers(db, shopId, [offer(matilda)], 'portal', monday))[0]);
    expect(first).toMatchObject({ created: true, changed: true });

    // The same offer again a day later: confirmed, but not changed.
    const tuesday = new Date('2026-12-08T10:00:00Z');
    const [same] = await upsertOffers(db, shopId, [offer(matilda)], 'portal', tuesday);
    expect(same).toMatchObject({ id: first.id, created: false, changed: false });
    let saved = await getOffer(db, first.id);
    expect(saved?.sourceUpdatedAt).toBe(monday.toISOString());
    expect(saved?.lastVerifiedAt).toBe(tuesday.toISOString());

    // A new price: changed.
    const wednesday = new Date('2026-12-09T10:00:00Z');
    const [cheaper] = await upsertOffers(
      db,
      shopId,
      [offer(matilda, { pricePaise: 24_900 })],
      'portal',
      wednesday,
    );
    expect(cheaper).toMatchObject({ created: false, changed: true });
    saved = await getOffer(db, first.id);
    expect(saved).toMatchObject({
      pricePaise: 24_900,
      title: 'Matilda',
      authors: ['An Author'],
      isbn13: MATILDA_ISBN,
      sourceUpdatedAt: wednesday.toISOString(),
    });
  });

  it('refuses offers that break the rules, at the database', async () => {
    const { db } = database;
    await expect(
      upsertOffers(db, shopId, [offer(wonder, { type: 'rent' })], 'portal', new Date()),
    ).rejects.toThrow();
    await expect(
      upsertOffers(db, shopId, [offer(wonder, { type: 'used' })], 'portal', new Date()),
    ).rejects.toThrow();
    await expect(
      upsertOffers(db, shopId, [offer(wonder, { pricePaise: -1 })], 'portal', new Date()),
    ).rejects.toThrow();
  });

  it('changes, confirms and deletes only the place’s own offers', async () => {
    const { db } = database;
    const used = must(
      (
        await upsertOffers(
          db,
          shopId,
          [offer(wonder, { type: 'used', condition: 'good', pricePaise: 15_000 })],
          'portal',
          new Date('2026-12-01T00:00:00Z'),
        )
      )[0],
    );

    expect(await updateOffer(db, otherShopId, used.id, { inStock: false }, new Date())).toBe(false);
    expect(await updateOffer(db, shopId, used.id, { inStock: false }, new Date())).toBe(true);
    expect((await getOffer(db, used.id))?.inStock).toBe(false);

    const now = new Date('2026-12-11T09:00:00Z');
    expect(await confirmOffers(db, shopId, now)).toBe(2);
    expect((await getOffer(db, used.id))?.lastVerifiedAt).toBe(now.toISOString());

    const list = await listProviderOffers(db, shopId, { page: 1 });
    expect(list.total).toBe(2);
    expect((await listProviderOffers(db, shopId, { q: 'wond', page: 1 })).total).toBe(1);
    expect((await listProviderOffers(db, shopId, { q: '978-0-14', page: 1 })).total).toBe(1);

    expect(await deleteOffer(db, otherShopId, used.id)).toBe(false);
    expect(await deleteOffer(db, shopId, used.id)).toBe(true);
    expect(await getOffer(db, used.id)).toBeNull();
  });

  it('lets an account manage a place only after an editor approves its claim', async () => {
    const { db } = database;
    expect(await isProviderMember(db, ownerId, shopId)).toBe(false);
    const found = await searchPlacesByName(db, 'ruled margin', '440010');
    expect(found.map((p) => p.name)).toEqual(['Ruled Margin Books']);

    const claim = await createClaim(db, ownerId, { providerId: shopId, role: 'Owner' });
    expect(claim).toMatchObject({ status: 'pending', placeName: 'Ruled Margin Books' });
    // Asking twice gives the same pending claim.
    expect((await createClaim(db, ownerId, { providerId: shopId, role: 'Owner' })).id).toBe(
      claim.id,
    );
    expect((await listClaims(db, 'pending')).map((c) => c.accountEmail)).toEqual([
      'owner@example.com',
    ]);

    const approved = await decideClaim(db, claim.id, { decision: 'approve' }, null);
    expect(approved.status).toBe('approved');
    expect(await isProviderMember(db, ownerId, shopId)).toBe(true);
    expect(await isProviderMember(db, strangerId, shopId)).toBe(false);
    expect((await managedPlaces(db, ownerId)).map((p) => [p.name, p.offerCount])).toEqual([
      ['Ruled Margin Books', 1],
    ]);

    await expect(decideClaim(db, claim.id, { decision: 'approve' }, null)).rejects.toThrow(
      ClaimError,
    );
    await expect(createClaim(db, ownerId, { providerId: shopId, role: 'Owner' })).rejects.toThrow(
      'You already manage this place',
    );
  });

  it('adds a new place at its PIN code’s centre when approved, and records rejections', async () => {
    const { db } = database;
    const place = {
      name: 'Pustak Kona',
      kind: 'stall' as const,
      address: 'Near Shankar Nagar Square',
      pincode: '440010',
      phone: null,
      website: null,
      lat: null,
      lng: null,
    };
    const claim = await createClaim(db, strangerId, { place, role: 'Runs the stall' });
    expect(claim).toMatchObject({
      providerId: null,
      placeName: 'Pustak Kona',
      placeArea: 'PIN 440010',
    });

    const approved = await decideClaim(db, claim.id, { decision: 'approve' }, ownerId);
    expect(approved.providerId).not.toBeNull();
    const added = await db.execute<{ source: string; city: string; lat: number; slug: string }>(sql`
      select source, city, ST_Y(location::geometry) as lat, slug from providers
      where id = ${approved.providerId}`);
    expect(added.rows[0]).toMatchObject({ source: 'portal', city: 'Nagpur', lat: 21.139 });
    expect(added.rows[0]?.slug).toMatch(/^pustak-kona-nagpur-p[0-9a-f]{10}$/);
    expect(await isProviderMember(db, strangerId, must(approved.providerId))).toBe(true);

    const second = await createClaim(db, strangerId, { providerId: otherShopId, role: 'Staff' });
    const rejected = await decideClaim(
      db,
      second.id,
      { decision: 'reject', reason: 'The library says nobody by this name works there.' },
      ownerId,
    );
    expect(rejected).toMatchObject({ status: 'rejected' });
    expect((await accountClaims(db, strangerId)).map((c) => c.status)).toEqual([
      'rejected',
      'approved',
    ]);
    await expect(
      createClaim(db, strangerId, { place: { ...place, pincode: '999999' }, role: 'Owner' }),
    ).rejects.toThrow('We do not know PIN code 999999');
  });
});
