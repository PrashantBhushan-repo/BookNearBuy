import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadEnv, workerEnvSchema } from '@booknearbuy/server';
import { startRedis, TEST_STORAGE_ENV } from '@booknearbuy/server/testing';
import { ML_QUEUE, POPULARITY_JOB } from '@booknearbuy/shared';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import type { StartedRedisContainer } from '@testcontainers/redis';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorker } from '../src/create-worker.js';
import { runMlJob } from '../src/ml/ml.processor.js';

const RUN = {
  rows: 3,
  model_version: 'popularity-v1',
  prior_mean: 4,
  prior_weight: 25,
  took_ms: 12,
};

/** A stand-in for the Python service: records requests and answers with a chosen reply. */
async function fakeMlService(reply: (req: IncomingMessage) => [number, unknown]) {
  const calls: string[] = [];
  const server: Server = createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    const [status, body] = reply(req);
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls, close: () => server.close() };
}

describe('runMlJob', () => {
  it('posts to the job endpoint and returns its summary', async () => {
    const ml = await fakeMlService(() => [200, RUN]);
    await expect(runMlJob(ml.url, '/jobs/popularity')).resolves.toEqual(RUN);
    expect(ml.calls).toEqual(['POST /jobs/popularity']);
    ml.close();
  });

  it('throws when the service fails, so the job is retried', async () => {
    const ml = await fakeMlService(() => [500, { detail: 'database unavailable' }]);
    await expect(runMlJob(ml.url, '/jobs/popularity')).rejects.toThrow(/500.*database unavailable/);
    ml.close();
  });

  it('throws when the reply is not a job summary', async () => {
    const ml = await fakeMlService(() => [200, { hello: 'world' }]);
    await expect(runMlJob(ml.url, '/jobs/popularity')).rejects.toThrow();
    ml.close();
  });
});

describe('popularity schedule', () => {
  let redis: StartedRedisContainer;
  let worker: INestApplicationContext;
  let queue: Queue;
  let ml: Awaited<ReturnType<typeof fakeMlService>>;

  beforeAll(async () => {
    [redis, ml] = await Promise.all([startRedis(), fakeMlService(() => [200, RUN])]);
    const env = loadEnv(workerEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgres://unused:unused@127.0.0.1:5432/unused',
      REDIS_URL: redis.getConnectionUrl(),
      ...TEST_STORAGE_ENV,
      ML_URL: ml.url,
      POPULARITY_EVERY_MS: '1000',
    });
    worker = await createWorker(env);
    queue = worker.get<Queue>(getQueueToken(ML_QUEUE));
  });

  afterAll(async () => {
    await worker?.close();
    ml?.close();
    await redis?.stop();
  });

  it('asks the ML service to recompute scores on schedule', async () => {
    await vi.waitFor(
      async () => expect(await queue.getCompletedCount()).toBeGreaterThanOrEqual(1),
      { timeout: 20_000, interval: 200 },
    );
    const [job] = await queue.getCompleted();
    expect(job?.name).toBe(POPULARITY_JOB);
    expect(job?.returnvalue).toEqual(RUN);
    expect(ml.calls[0]).toBe('POST /jobs/popularity');
  });

  it('keeps exactly one schedule, retried with backoff', async () => {
    expect(await queue.getJobSchedulersCount()).toBe(1);
    const [job] = await queue.getCompleted();
    expect(job?.opts.attempts).toBe(5);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 30_000 });
  });
});
