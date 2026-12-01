import 'reflect-metadata';
import { loadEnv, workerEnvSchema } from '@booknearbuy/server';
import { startRedis, TEST_STORAGE_ENV } from '@booknearbuy/server/testing';
import { HEARTBEAT_JOB, SYSTEM_QUEUE } from '@booknearbuy/shared';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import type { StartedRedisContainer } from '@testcontainers/redis';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorker } from '../src/create-worker.js';

describe('worker heartbeat', () => {
  let redis: StartedRedisContainer;
  let worker: INestApplicationContext;
  let queue: Queue;

  beforeAll(async () => {
    redis = await startRedis();
    const env = loadEnv(workerEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      // Postgres is not used yet, but the variable is already required.
      DATABASE_URL: 'postgres://unused:unused@127.0.0.1:5432/unused',
      REDIS_URL: redis.getConnectionUrl(),
      ...TEST_STORAGE_ENV,
      HEARTBEAT_INTERVAL_MS: '200',
    });
    worker = await createWorker(env);
    queue = worker.get<Queue>(getQueueToken(SYSTEM_QUEUE));
  });

  afterAll(async () => {
    await worker?.close();
    await redis?.stop();
  });

  it('processes the scheduled heartbeat job', async () => {
    await vi.waitFor(
      async () => expect(await queue.getCompletedCount()).toBeGreaterThanOrEqual(2),
      { timeout: 20_000, interval: 200 },
    );

    const [job] = await queue.getCompleted();
    expect(job?.name).toBe(HEARTBEAT_JOB);
    expect(await queue.getFailedCount()).toBe(0);
  });

  it('applies retries with backoff to jobs on the queue', async () => {
    const [job] = await queue.getCompleted();

    expect(job?.opts.attempts).toBe(3);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 1_000 });
  });

  it('keeps exactly one heartbeat schedule', async () => {
    expect(await queue.getJobSchedulersCount()).toBe(1);
  });
});
