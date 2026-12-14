import 'reflect-metadata';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { startRedis } from '@booknearbuy/server/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addressSaltKey, ClientAddresses } from '../src/common/client-addresses.js';

describe('ClientAddresses', () => {
  let container: StartedRedisContainer;
  let redis: Redis;
  const day1 = new Date('2026-12-14T10:00:00Z');
  const day2 = new Date('2026-12-15T10:00:00Z');

  beforeAll(async () => {
    container = await startRedis();
    redis = new Redis(container.getConnectionUrl());
    await redis.ping(); // the API connects at startup, before the first request
  });
  afterAll(async () => {
    redis?.disconnect();
    await container?.stop();
  });

  it('gives one address the same key all day, in every process, and a new one tomorrow', async () => {
    const one = new ClientAddresses(redis);
    const two = new ClientAddresses(redis); // another API process
    const a = await one.keyFor({ ip: '198.51.100.1' }, day1);
    expect(await two.keyFor({ ip: '198.51.100.1' }, day1)).toBe(a);
    expect(await one.keyFor({ ip: '198.51.100.2' }, day1)).not.toBe(a);
    expect(await one.keyFor({ ip: '198.51.100.1' }, day2)).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
  });

  it('keeps the salt only in Redis, and only for two days', async () => {
    const ttl = await redis.ttl(addressSaltKey('2026-12-14'));
    expect(ttl).toBeGreaterThan(86_400);
    expect(ttl).toBeLessThanOrEqual(2 * 86_400);
  });

  it('still answers when Redis is away, with a salt of its own', async () => {
    const broken = new Redis('redis://127.0.0.1:1', { lazyConnect: true, maxRetriesPerRequest: 0 });
    broken.on('error', () => undefined);
    const key = await new ClientAddresses(broken).keyFor({ ip: '198.51.100.1' }, day1);
    expect(key).toMatch(/^[0-9a-f]{24}$/);
    broken.disconnect();
  });
});
