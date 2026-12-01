import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { appMeta } from '../src/db/schema.js';
import { startPostgres } from '../src/testing/index.js';

describe('database migrations', () => {
  let container: StartedPostgreSqlContainer;
  let database: Database;

  beforeAll(async () => {
    container = await startPostgres();
    await runMigrations(container.getConnectionUri());
    database = createDatabase(container.getConnectionUri());
  });

  afterAll(async () => {
    await database?.close();
    await container?.stop();
  });

  it('enables the extensions the project depends on', async () => {
    const result = await database.pool.query<{ extname: string }>(
      'select extname from pg_extension',
    );

    expect(result.rows.map((row) => row.extname)).toEqual(
      expect.arrayContaining(['postgis', 'vector', 'pg_trgm', 'unaccent']),
    );
  });

  it('creates app_meta', async () => {
    await database.db.insert(appMeta).values({ key: 'stage', value: 'F1' });

    const rows = await database.db.select().from(appMeta);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'stage', value: 'F1' });
  });

  it('can be run again without errors', async () => {
    await expect(runMigrations(container.getConnectionUri())).resolves.toBeUndefined();
  });
});
