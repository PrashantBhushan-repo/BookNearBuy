import type { ProviderImportRow } from '@booknearbuy/shared';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  fillProviderAreas,
  hideMissingProviders,
  nearbyProviders,
  pincodeLocation,
  providerBySlug,
  providerSlug,
  upsertPincodes,
  upsertProviders,
} from '../src/providers/provider-queries.js';
import { startPostgres } from '../src/testing/index.js';

// Sitabuldi, Nagpur; the other places are real Nagpur neighbourhoods at their real distances.
const SITABULDI = { lat: 21.146, lng: 79.083 };

const place = (
  ref: string,
  name: string,
  lat: number,
  lng: number,
  extra = {},
): ProviderImportRow => ({
  source: 'osm',
  sourceRef: ref,
  name,
  kind: 'bookstore',
  lat,
  lng,
  address: null,
  area: null,
  city: 'Nagpur',
  state: 'Maharashtra',
  pincode: null,
  phone: null,
  website: null,
  openingHours: null,
  sourceUpdatedAt: '2026-11-02T10:00:00Z',
  ...extra,
});

describe('providers: places with locations', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;

  beforeAll(async () => {
    postgres = await startPostgres();
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    await upsertProviders(database.db, [
      place('node/1', 'Sitabuldi Book Depot', 21.1465, 79.0835, { area: 'Sitabuldi' }),
      place('node/2', 'Dharampeth Books', 21.1395, 79.0645, { area: 'Dharampeth' }),
      place('way/3', 'Divisional Library', 21.152, 79.088, { kind: 'library' }),
      place('node/4', 'Itwari Old Books', 21.1575, 79.1105, { kind: 'stall' }),
      place('node/5', 'Pune Book House', 18.52, 73.856), // about 700 km away
    ]);
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('lists places within the radius, nearest first, with distances in metres', async () => {
    const { providers, counts } = await nearbyProviders(database.db, {
      ...SITABULDI,
      radius: 5_000,
      limit: 20,
    });
    expect(providers.map((p) => p.name)).toEqual([
      'Sitabuldi Book Depot',
      'Divisional Library',
      'Dharampeth Books',
      'Itwari Old Books',
    ]);
    expect(providers[0]?.distanceMeters).toBeLessThan(100);
    // Dharampeth is about 2 km from Sitabuldi.
    expect(providers[2]?.distanceMeters).toBeGreaterThan(1_800);
    expect(providers[2]?.distanceMeters).toBeLessThan(2_300);
    expect(counts).toEqual({ bookstore: 2, library: 1, stall: 1 });
  });

  it('filters by kind and keeps the counts for every kind', async () => {
    const { providers, counts } = await nearbyProviders(database.db, {
      ...SITABULDI,
      radius: 5_000,
      kind: 'library',
      limit: 20,
    });
    expect(providers.map((p) => p.name)).toEqual(['Divisional Library']);
    expect(counts.bookstore).toBe(2);
  });

  it('opens a place by slug, with a link back to its source', async () => {
    const slug = providerSlug({
      name: 'Dharampeth Books',
      area: 'Dharampeth',
      city: 'Nagpur',
      sourceRef: 'node/2',
    });
    expect(slug).toBe('dharampeth-books-dharampeth-n2');
    const found = await providerBySlug(database.db, slug, SITABULDI);
    expect(found).toMatchObject({
      name: 'Dharampeth Books',
      kind: 'bookstore',
      sourceUrl: 'https://www.openstreetmap.org/node/2',
      sourceUpdatedAt: '2026-11-02T10:00:00.000Z',
    });
    expect(found?.lat).toBeCloseTo(21.1395, 4);
    expect(found?.distanceMeters).toBeGreaterThan(1_800);
  });

  it('gives names without Latin letters a slug from the source id', () => {
    expect(providerSlug({ name: 'ग्रंथालय', area: null, city: null, sourceRef: 'way/77' })).toBe(
      'place-w77',
    );
  });

  it('hides places a new file no longer has, and shows them again if they return', async () => {
    const before = new Date();
    await upsertProviders(
      database.db,
      [place('node/1', 'Sitabuldi Book Depot', 21.1465, 79.0835, { area: 'Sitabuldi' })],
      new Date(before.getTime() + 1_000),
    );
    expect(await hideMissingProviders(database.db, 'osm', new Date(before.getTime() + 1_000))).toBe(
      4,
    );
    const { providers } = await nearbyProviders(database.db, {
      ...SITABULDI,
      radius: 5_000,
      limit: 20,
    });
    expect(providers.map((p) => p.name)).toEqual(['Sitabuldi Book Depot']);

    const again = await upsertProviders(database.db, [
      place('node/2', 'Dharampeth Books', 21.1395, 79.0645, { area: 'Dharampeth' }),
    ]);
    expect(again).toEqual({ added: 0, updated: 1 });
    expect(await providerBySlug(database.db, 'dharampeth-books-dharampeth-n2')).not.toBeNull();
  });

  it('turns a PIN code into a point', async () => {
    await upsertPincodes(database.db, [
      {
        pincode: '440012',
        place: 'Sitabuldi',
        district: 'Nagpur',
        state: 'Maharashtra',
        ...SITABULDI,
      },
    ]);
    expect(await pincodeLocation(database.db, '440012')).toMatchObject({
      place: 'Sitabuldi',
      district: 'Nagpur',
      lat: 21.146,
      lng: 79.083,
    });
    expect(await pincodeLocation(database.db, '999999')).toBeNull();
  });

  it('gives places without an address the nearest district and state, nothing finer', async () => {
    await upsertProviders(database.db, [
      place('node/9', 'Unnamed Lane Library', 21.1462, 79.0832, {
        kind: 'library',
        city: null,
        state: null,
      }),
    ]);
    await fillProviderAreas(database.db);
    expect(await providerBySlug(database.db, 'unnamed-lane-library-n9')).toMatchObject({
      area: null,
      city: 'Nagpur',
      state: 'Maharashtra',
      pincode: null,
    });
  });
});
