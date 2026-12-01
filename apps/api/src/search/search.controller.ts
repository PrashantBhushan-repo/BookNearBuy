import { createHash } from 'node:crypto';
import { searchBooks, type Database } from '@booknearbuy/server';
import {
  searchQuerySchema,
  searchResponseSchema,
  type SearchQuery,
  type SearchResponse,
} from '@booknearbuy/shared';
import { Controller, Get, Inject, Logger, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { validate } from '../common/validate.js';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';

/** How long a search answer is reused. Short: imports change the catalogue in the background. */
export const SEARCH_CACHE_SECONDS = 120;

/** A cache call that takes longer than this is abandoned: a slow cache must not slow search. */
const CACHE_TIMEOUT_MS = 200;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** One key per distinct question. Bump the version when the answer's shape or ranking changes. */
export function searchCacheKey(query: SearchQuery): string {
  const normalised = { ...query, q: query.q.toLowerCase().replace(/\s+/g, ' ') };
  const ordered = Object.fromEntries(
    Object.entries(normalised).sort(([a], [b]) => a.localeCompare(b)),
  );
  return `search:v1:${createHash('sha256').update(JSON.stringify(ordered)).digest('hex').slice(0, 32)}`;
}

/**
 * Search reads only Redis and PostgreSQL, never a provider. Redis is a shortcut, not a
 * requirement: if it is down, the answer comes from PostgreSQL and the page still works.
 */
@Controller('search')
export class SearchController {
  private readonly logger = new Logger(SearchController.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get()
  async search(
    @Query() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SearchResponse> {
    const query = validate(searchQuerySchema, raw);
    const key = searchCacheKey(query);

    const cached = await this.readCache(key);
    if (cached) {
      reply.header('x-cache', 'hit');
      return cached;
    }

    const result = await searchBooks(this.database.db, query);
    reply.header('x-cache', 'miss');
    await this.writeCache(key, result);
    return result;
  }

  private async readCache(key: string): Promise<SearchResponse | null> {
    try {
      const text = await withTimeout(this.redis.get(key), CACHE_TIMEOUT_MS);
      if (!text) return null;
      // Checked like any input: a stale or corrupt entry is ignored, not served.
      const parsed = searchResponseSchema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : null;
    } catch (error) {
      this.logger.warn(`Search cache unavailable: ${(error as Error).message}`);
      return null;
    }
  }

  private async writeCache(key: string, result: SearchResponse): Promise<void> {
    try {
      await withTimeout(
        this.redis.set(key, JSON.stringify(result), 'EX', SEARCH_CACHE_SECONDS),
        CACHE_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(`Could not cache search: ${(error as Error).message}`);
    }
  }
}
