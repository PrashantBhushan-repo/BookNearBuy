import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadEnv, workerEnvSchema } from '@booknearbuy/server';
import { TEST_STORAGE_ENV } from '@booknearbuy/server/testing';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedsProcessor } from '../src/recommendations/feeds.processor.js';

describe('FeedsProcessor', () => {
  let server: Server;
  let calls = 0;
  let answer: { status: number; body: unknown } = {
    status: 200,
    body: { build: 'b1', books: 10, lists: 3, seconds: 0.1 },
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      calls++;
      if (req.method !== 'POST' || req.url !== '/feeds/rebuild') {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = answer.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });

  afterAll(() => server.close());

  const processor = () =>
    new FeedsProcessor(
      loadEnv(workerEnvSchema, {
        DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
        REDIS_URL: 'redis://127.0.0.1:6379',
        ...TEST_STORAGE_ENV,
        ML_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      }),
    );
  const job = { name: 'rebuild-feeds' } as unknown as Job;

  it('asks the ML service to rebuild and returns what it built', async () => {
    expect(await processor().process(job)).toEqual({
      build: 'b1',
      books: 10,
      lists: 3,
      seconds: 0.1,
    });
    expect(calls).toBe(1);
  });

  it('fails when the ML service fails, so BullMQ retries', async () => {
    answer = { status: 500, body: {} };
    await expect(processor().process(job)).rejects.toThrow(/500/);
  });

  it('refuses an answer that does not look like a rebuild', async () => {
    answer = { status: 200, body: { nonsense: true } };
    await expect(processor().process(job)).rejects.toThrow();
  });
});
