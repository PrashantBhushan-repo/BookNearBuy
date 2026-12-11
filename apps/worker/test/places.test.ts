import {
  createDatabase,
  createImportRun,
  createMemoryStorage,
  getImportRun,
  nearbyProviders,
  pincodeLocation,
  runMigrations,
  type Database,
} from '@booknearbuy/server';
import { startPostgres } from '@booknearbuy/server/testing';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlacesImporter } from '../src/catalog/places.importer.js';

const SITABULDI = { lat: 21.146, lng: 79.083, radius: 5_000, limit: 20 };

const line = (ref: string, name: string, extra: object = {}) =>
  JSON.stringify({
    source: 'osm',
    sourceRef: ref,
    name,
    kind: 'bookstore',
    lat: 21.1465,
    lng: 79.0835,
    sourceUpdatedAt: '2025-01-01T00:00:00Z',
    ...extra,
  });

describe('places imports', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  const storage = createMemoryStorage();
  let importer: PlacesImporter;

  const run = async (kind: 'places' | 'pincodes') =>
    (await createImportRun(database.db, { kind, label: kind, jobsTotal: 1, params: {} })).id;
  const names = async () =>
    (await nearbyProviders(database.db, SITABULDI)).providers.map((p) => p.name);

  beforeAll(async () => {
    postgres = await startPostgres();
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    importer = new PlacesImporter(database, storage);
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('loads PIN codes, skipping malformed lines', async () => {
    await storage.put(
      'pins.tsv',
      '440012\tSitabuldi\tNagpur\tMaharashtra\t21.146\t79.083\n44001\tBroken\t\t\t1\t1\n',
      'text/tab-separated-values',
    );
    const runId = await run('pincodes');
    expect(await importer.importPincodes({ runId, objectKey: 'pins.tsv' })).toMatchObject({
      seen: 2,
      added: 1,
      failed: 1,
    });
    expect(await pincodeLocation(database.db, '440012')).toMatchObject({ district: 'Nagpur' });
    expect((await getImportRun(database.db, runId))?.status).toBe('done');
  });

  it('saves places, filling district and state from the nearest PIN code', async () => {
    await storage.put(
      'a.ndjson',
      [line('node/1', 'Corner Books'), line('node/2', 'Lane Library', { kind: 'library' })].join(
        '\n',
      ),
      'application/x-ndjson',
    );
    const result = await importer.importPlaces({
      runId: await run('places'),
      objectKey: 'a.ndjson',
      source: 'osm',
    });
    expect(result).toMatchObject({ seen: 2, added: 2, failed: 0, hidden: 0 });
    const { providers } = await nearbyProviders(database.db, SITABULDI);
    expect(providers.map((p) => [p.name, p.city])).toEqual([
      ['Corner Books', 'Nagpur'],
      ['Lane Library', 'Nagpur'],
    ]);
  });

  it('never hides places because of a file with a broken row', async () => {
    await storage.put(
      'b.ndjson',
      [
        line('node/1', 'Corner Books'),
        '{not json',
        line('node/3', 'Wrong', { source: 'other' }),
      ].join('\n'),
      'application/x-ndjson',
    );
    const result = await importer.importPlaces({
      runId: await run('places'),
      objectKey: 'b.ndjson',
      source: 'osm',
    });
    expect(result).toMatchObject({ updated: 1, failed: 2, hidden: 0 });
    expect(await names()).toEqual(['Corner Books', 'Lane Library']);
  });

  it('hides places a clean file no longer has', async () => {
    await storage.put('c.ndjson', line('node/1', 'Corner Books'), 'application/x-ndjson');
    const result = await importer.importPlaces({
      runId: await run('places'),
      objectKey: 'c.ndjson',
      source: 'osm',
    });
    expect(result).toMatchObject({ updated: 1, failed: 0, hidden: 1 });
    expect(await names()).toEqual(['Corner Books']);
  });
});
