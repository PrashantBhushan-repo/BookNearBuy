/** Throwaway Postgres and Redis containers for integration tests. Never imported by app code. */
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { GenericContainer, getContainerRuntimeClient, ImageName } from 'testcontainers';

// Same Dockerfile and Redis version as Docker Compose, so tests match local behaviour.
// After changing infra/postgres, delete the old image once:
//   docker image rm booknearbuy-postgres:16-test
const POSTGRES_IMAGE = 'booknearbuy-postgres:16-test';
const REDIS_IMAGE = 'redis:7.4.12-alpine';
const dockerContext = fileURLToPath(new URL('../../../../infra/postgres', import.meta.url));

const buildPostgresImage = () =>
  GenericContainer.fromDockerfile(dockerContext).build(POSTGRES_IMAGE, { deleteOnExit: false });

/**
 * Builds the test image only when it is missing. Several packages run their tests at once (and
 * CI builds the image beforehand); rebuilding it in each one let the test library's cleanup of a
 * finished run delete an image another run was about to use.
 */
async function ensurePostgresImage(): Promise<void> {
  const client = await getContainerRuntimeClient();
  if (!(await client.image.exists(ImageName.fromString(POSTGRES_IMAGE)))) {
    await buildPostgresImage();
  }
}

export async function startPostgres(): Promise<StartedPostgreSqlContainer> {
  await ensurePostgresImage();
  try {
    return await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  } catch (error) {
    // The image vanished between the check and the start: build it once more and retry.
    if (!/no such image/i.test(String(error))) throw error;
    await buildPostgresImage();
    return new PostgreSqlContainer(POSTGRES_IMAGE).start();
  }
}

export function startRedis(): Promise<StartedRedisContainer> {
  return new RedisContainer(REDIS_IMAGE).start();
}

/** Storage settings for tests that build a whole app but never touch real storage. */
export const TEST_STORAGE_ENV = {
  S3_ENDPOINT: 'http://127.0.0.1:1',
  S3_BUCKET: 'booknearbuy-test',
  S3_ACCESS_KEY_ID: 'test',
  S3_SECRET_ACCESS_KEY: 'test',
} as const;

export const TEST_ADMIN_TOKEN = 'test-admin-token-at-least-24-chars';
