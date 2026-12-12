import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  SyncError,
  claimDueSyncs,
  createSync,
  finishSync,
  getSync,
  listSyncs,
  makeSyncDue,
  setSyncEnabled,
} from '../src/offers/syncs.js';
import { upsertProviders } from '../src/providers/provider-queries.js';
import { startPostgres } from '../src/testing/index.js';

describe('partner feed syncs', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  let librarySlug = '';

  beforeAll(async () => {
    postgres = await startPostgres();
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    await upsertProviders(
      database.db,
      [
        {
          source: 'osm',
          sourceRef: 'node/7',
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
    librarySlug =
      (await database.db.execute<{ slug: string }>(sql`select slug from providers`)).rows[0]
        ?.slug ?? '';
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('adds a feed to a place by slug, or creates an online seller without a location', async () => {
    const library = await createSync(database.db, {
      placeSlug: librarySlug,
      format: 'library-holdings',
      url: 'https://library.example/holdings',
      intervalMinutes: 60,
    });
    expect(library).toMatchObject({ providerName: 'Town Children Library', enabled: true });

    const seller = await createSync(database.db, {
      newPlace: {
        name: 'Paper Kite Books Online',
        kind: 'online-new',
        website: 'https://kite.example',
      },
      format: 'offers-feed',
      url: 'https://kite.example/feed.json',
      intervalMinutes: 360,
    });
    expect(seller).toMatchObject({
      providerKind: 'online-new',
      providerSlug: expect.stringMatching(/^paper-kite-books-online-/),
    });
    const place = await database.db.execute<{ location: unknown; website: string }>(
      sql`select location, website from providers where id = ${seller.providerId}`,
    );
    expect(place.rows[0]).toEqual({ location: null, website: 'https://kite.example' });
    expect((await listSyncs(database.db)).map((s) => s.providerName)).toEqual([
      'Paper Kite Books Online',
      'Town Children Library',
    ]);
  });

  it('refuses an unknown place and the same address twice', async () => {
    const add = (placeSlug: string) =>
      createSync(database.db, {
        placeSlug,
        format: 'library-holdings',
        url: 'https://library.example/holdings',
        intervalMinutes: 60,
      });
    await expect(add('no-such-place')).rejects.toMatchObject({ code: 'not-found' });
    await expect(add(librarySlug)).rejects.toBeInstanceOf(SyncError);
  });

  it('claims each due feed once, and moves its next run forward', async () => {
    const now = new Date(Date.now() + 1_000);
    const [first, second] = await Promise.all([
      claimDueSyncs(database.db, now),
      claimDueSyncs(database.db, now),
    ]);
    expect([...(first ?? []), ...(second ?? [])]).toHaveLength(2);
    expect(await claimDueSyncs(database.db, now)).toEqual([]);
    const [one] = await listSyncs(database.db);
    expect(new Date(one?.nextRunAt ?? 0).getTime()).toBeGreaterThan(now.getTime());
  });

  it('pausing stops claims; "run now" makes it due again', async () => {
    const [sync] = await listSyncs(database.db);
    const id = sync?.id ?? '';
    await setSyncEnabled(database.db, id, false);
    expect(await makeSyncDue(database.db, id)).toBe(false);
    await setSyncEnabled(database.db, id, true);
    expect(await makeSyncDue(database.db, id)).toBe(true);
    expect(await claimDueSyncs(database.db, new Date(Date.now() + 1_000))).toEqual([id]);
  });

  it('keeps the ETag only from a successful read', async () => {
    const [sync] = await listSyncs(database.db);
    const id = sync?.id ?? '';
    await finishSync(database.db, id, { status: 'ok', etag: '"a"' });
    await finishSync(database.db, id, { status: 'failed', error: 'HTTP 500', etag: '"b"' });
    expect(await getSync(database.db, id)).toMatchObject({ etag: '"a"', lastStatus: 'failed' });
  });

  it('a good read freshens an online seller, but never an OpenStreetMap library', async () => {
    const old = new Date(Date.now() - 86_400_000).toISOString();
    await database.db.execute(sql`update providers set last_verified_at = ${old}::timestamptz`);
    const verified = async () =>
      Object.fromEntries(
        (
          await database.db.execute<{ source: string; fresh: boolean }>(
            sql`select source, last_verified_at > now() - interval '1 minute' as fresh
                from providers`,
          )
        ).rows.map((r) => [r.source, r.fresh]),
      );

    const syncs = await listSyncs(database.db);
    for (const sync of syncs) {
      await finishSync(database.db, sync.id, { status: 'failed', error: 'HTTP 500' });
    }
    expect(await verified()).toEqual({ osm: false, partner: false });

    for (const sync of syncs) await finishSync(database.db, sync.id, { status: 'not-modified' });
    expect(await verified()).toEqual({ osm: false, partner: true });
  });
});
