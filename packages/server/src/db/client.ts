import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export interface Database {
  pool: pg.Pool;
  db: NodePgDatabase<typeof schema>;
  close: () => Promise<void>;
}

export function createDatabase(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 2_000 });
  // Without a listener, an idle connection dropped by Postgres would crash the process.
  pool.on('error', (error) => console.warn(`Postgres connection error: ${error.message}`));

  return {
    pool,
    db: drizzle(pool, { schema }),
    close: () => pool.end(),
  };
}
