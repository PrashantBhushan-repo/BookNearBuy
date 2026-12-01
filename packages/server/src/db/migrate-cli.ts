import { baseEnvSchema, loadEnvOrExit } from '../config/env.js';
import { runMigrations } from './migrate.js';

const env = loadEnvOrExit(baseEnvSchema.pick({ DATABASE_URL: true }));

await runMigrations(env.DATABASE_URL);
console.log('Database migrations are up to date.');
