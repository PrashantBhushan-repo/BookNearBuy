import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../infrastructure/infrastructure.module.js';

export interface Limit {
  /** Name of what is limited, e.g. "login". */
  bucket: string;
  max: number;
  windowSeconds: number;
}

/** Sign-in attempts per address, emails per address, sign-ups per network address. */
export const LIMITS = {
  loginFailures: { bucket: 'login-fail', max: 5, windowSeconds: 15 * 60 },
  emailsPerAddress: { bucket: 'email', max: 5, windowSeconds: 60 * 60 },
  signupsPerIp: { bucket: 'signup-ip', max: 20, windowSeconds: 60 * 60 },
} satisfies Record<string, Limit>;

/**
 * Fixed-window counters in Redis: INCR a key, give it an expiry on first use. If Redis is down
 * the request is allowed (and logged): a broken counter must not lock every parent out.
 */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one more and says whether the limit is now exceeded. */
  async hit(limit: Limit, id: string): Promise<boolean> {
    try {
      const key = this.key(limit, id);
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, limit.windowSeconds);
      return count > limit.max;
    } catch (error) {
      this.logger.warn(`Rate limit not checked (${limit.bucket}): ${(error as Error).message}`);
      return false;
    }
  }

  /** True if the limit is already used up, without counting. */
  async isBlocked(limit: Limit, id: string): Promise<boolean> {
    try {
      const count = Number((await this.redis.get(this.key(limit, id))) ?? 0);
      return count >= limit.max;
    } catch {
      return false;
    }
  }

  async reset(limit: Limit, id: string): Promise<void> {
    await this.redis.del(this.key(limit, id)).catch(() => undefined);
  }

  private key(limit: Limit, id: string): string {
    return `rate:${limit.bucket}:${id}`;
  }
}
