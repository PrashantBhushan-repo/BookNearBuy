import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './client.js';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Applies every pending migration. Safe to run repeatedly. */
export async function runMigrations(connectionString: string): Promise<void> {
  const database = createDatabase(connectionString);
  try {
    await migrate(database.db, { migrationsFolder });
  } finally {
    await database.close();
  }
}
