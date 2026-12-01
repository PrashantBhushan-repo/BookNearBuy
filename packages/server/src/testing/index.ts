/** Throwaway Postgres and Redis containers for integration tests. Never imported by app code. */
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { GenericContainer } from 'testcontainers';

// Same Dockerfile and Redis version as Docker Compose, so tests match local behaviour.
const POSTGRES_IMAGE = 'booknearbuy-postgres:16-test';
const REDIS_IMAGE = 'redis:7.4.12-alpine';
const dockerContext = fileURLToPath(new URL('../../../../infra/postgres', import.meta.url));

export async function startPostgres(): Promise<StartedPostgreSqlContainer> {
  await GenericContainer.fromDockerfile(dockerContext).build(POSTGRES_IMAGE, {
    deleteOnExit: false,
  });
  return new PostgreSqlContainer(POSTGRES_IMAGE).start();
}

export function startRedis(): Promise<StartedRedisContainer> {
  return new RedisContainer(REDIS_IMAGE).start();
}
