import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { REDIS } from '../infrastructure/infrastructure.module.js';
import { withTimeout } from './with-timeout.js';

/** Two days, so yesterday's salt is still there for requests that straddle midnight. */
const SALT_TTL_SECONDS = 2 * 86_400;
const SALT_TIMEOUT_MS = 200;
/** After Redis failed, ask again this soon instead of keeping a salt of our own all day. */
const RETRY_AFTER_MS = 30_000;

export const addressSaltKey = (day: string) => `addr-salt:v1:${day}`;

/**
 * Turns a visitor's address into a short key for rate limits (N8). A plain SHA-256 of an IPv4
 * address can be reversed by trying all 4 billion of them, so the key is an HMAC with a random
 * salt that changes every UTC day and is kept only in Redis: once the salt expires nobody can
 * tell which address a key was, and keys from two days cannot be linked. Every API process
 * shares the day's salt, so limits hold across processes.
 */
@Injectable()
export class ClientAddresses {
  private readonly logger = new Logger(ClientAddresses.name);
  private cached: { day: string; salt: string; until: number } | undefined;

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** `request.ip` is the visitor's address because only our own proxies are trusted. */
  async keyFor(request: Pick<FastifyRequest, 'ip'>, now = new Date()): Promise<string> {
    const salt = await this.saltFor(now.toISOString().slice(0, 10));
    return createHmac('sha256', salt).update(request.ip).digest('hex').slice(0, 24);
  }

  private async saltFor(day: string): Promise<string> {
    const now = Date.now();
    if (this.cached?.day === day && now < this.cached.until) return this.cached.salt;
    let salt: string;
    let until = Number.POSITIVE_INFINITY;
    try {
      const key = addressSaltKey(day);
      const fresh = randomBytes(32).toString('base64');
      // The first process of the day sets it; everyone else reads that one.
      await withTimeout(this.redis.set(key, fresh, 'EX', SALT_TTL_SECONDS, 'NX'), SALT_TIMEOUT_MS);
      salt = (await withTimeout(this.redis.get(key), SALT_TIMEOUT_MS)) ?? fresh;
    } catch (error) {
      // Limits then apply per process until Redis answers again: no worse than Redis down.
      this.logger.warn(`Address salt not shared: ${(error as Error).message}`);
      // Keep using the last salt of the day if there was one, so keys do not jump around.
      salt = this.cached?.day === day ? this.cached.salt : randomBytes(32).toString('base64');
      until = now + RETRY_AFTER_MS;
    }
    this.cached = { day, salt, until };
    return salt;
  }
}
