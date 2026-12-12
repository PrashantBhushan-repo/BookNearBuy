import { liveOffersForIsbn, type Database } from '@booknearbuy/server';
import {
  compareQuerySchema,
  isbn13Schema,
  liveOfferSchema,
  rankOffers,
  toIsbn13,
  type CompareResponse,
  type LiveOffer,
} from '@booknearbuy/shared';
import {
  Controller,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { withTimeout } from '../common/with-timeout.js';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';

/**
 * How long one edition's live offers are reused. Short, because shops change prices through
 * the portal, files, webhooks and feeds at any time; every card still shows its own date.
 */
export const COMPARE_CACHE_SECONDS = 60;
const CACHE_TIMEOUT_MS = 200;

/** The cached list holds no location: one entry per edition serves every family. */
export const compareCacheKey = (isbn13: string) => `compare:v1:${isbn13}`;

const cachedSchema = z.object({ offers: z.array(liveOfferSchema) }).nullable();

/**
 * Every way to get one edition, ranked for the family's point (N6). Reads Redis and PostgreSQL
 * only, never a provider. The point is rounded to about 100 m, used for this answer and never
 * stored, cached or logged (request logs drop the query string).
 */
@Controller('editions')
export class CompareController {
  private readonly logger = new Logger(CompareController.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** GET /editions/9780141365466/offers?lat=21.146&lng=79.083 */
  @Get(':isbn/offers')
  async offers(
    @Param('isbn') isbn: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompareResponse> {
    const isbn13 = validate(isbn13Schema, toIsbn13(isbn) ?? isbn);
    const point = validate(compareQuerySchema, query);
    const now = new Date();

    let live = await this.readCache(isbn13);
    reply.header('x-cache', live ? 'hit' : 'miss');
    if (live === undefined) {
      const found = await liveOffersForIsbn(this.database.db, isbn13, now);
      await this.writeCache(isbn13, found);
      live = found;
    }
    if (live === null) throw new NotFoundException('No edition with this ISBN');

    // The answer depends on where the family is: never kept by a browser or a shared cache.
    reply.header('Cache-Control', 'private, no-store');
    const origin =
      point.lat !== undefined && point.lng !== undefined
        ? { lat: point.lat, lng: point.lng }
        : null;
    return rankOffers(isbn13, live, origin, now);
  }

  /** undefined: not cached (or Redis is down); null: cached "no such edition". */
  private async readCache(isbn13: string): Promise<LiveOffer[] | null | undefined> {
    try {
      const text = await withTimeout(this.redis.get(compareCacheKey(isbn13)), CACHE_TIMEOUT_MS);
      if (!text) return undefined;
      const parsed = cachedSchema.safeParse(JSON.parse(text));
      if (!parsed.success) return undefined;
      return parsed.data ? parsed.data.offers : null;
    } catch (error) {
      this.logger.warn(`Compare cache unavailable: ${(error as Error).message}`);
      return undefined;
    }
  }

  private async writeCache(isbn13: string, offers: LiveOffer[] | null): Promise<void> {
    try {
      await withTimeout(
        this.redis.set(
          compareCacheKey(isbn13),
          JSON.stringify(offers ? { offers } : null),
          'EX',
          COMPARE_CACHE_SECONDS,
        ),
        CACHE_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(`Could not cache offers: ${(error as Error).message}`);
    }
  }
}
