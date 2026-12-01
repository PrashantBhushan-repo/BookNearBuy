import { Redis, type RedisOptions } from 'ioredis';

export function createRedis(url: string, options: RedisOptions = {}): Redis {
  const redis = new Redis(url, options);
  // ioredis reconnects by itself; the listener keeps a lost connection from crashing the process.
  redis.on('error', (error) => console.warn(`Redis connection error: ${error.message}`));
  return redis;
}
