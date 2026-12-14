import { countOutbound, findOutboundOffer, type ApiEnv, type Database } from '@booknearbuy/server';
import {
  defaultAction,
  offerGonePath,
  outboundDestination,
  outboundQuerySchema,
} from '@booknearbuy/shared';
import { Controller, Get, Inject, Logger, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { withTimeout } from '../common/with-timeout.js';
import { API_ENV, DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';
import { MetricsService } from '../metrics/metrics.service.js';

const COUNT_TIMEOUT_MS = 200;
/** One address counts at most this many clicks an hour; more are redirected, not counted. */
export const OUTBOUND_PER_HOUR = { bucket: 'outbound', max: 30, windowSeconds: 3600 };
/** The same address clicking the same offer again within this time is counted once. */
export const OUTBOUND_REPEAT_SECONDS = 3600;
export const outboundSeenKey = (addressKey: string, offerId: string) =>
  `outbound-seen:${addressKey}:${offerId}`;
const BOTS = /bot|crawl|spider|slurp|preview|fetch|monitor|curl|wget|python|headless/i;

export type CountDecision =
  'counted' | 'privacy' | 'prefetch' | 'not-a-click' | 'bot' | 'repeat' | 'limit';

/**
 * Whether a request is a person clicking a link on our own pages, the only thing we count.
 * Browsers send Sec-Fetch-* on every request and scripts on other sites cannot fake them, so
 * crawlers, link previews, prefetches and other sites' links fall out. Under Global Privacy
 * Control nothing is counted at all. The family is redirected in every case.
 */
export function countDecision(method: string, headers: FastifyRequest['headers']): CountDecision {
  if (headers['sec-gpc'] === '1') return 'privacy';
  const purpose = `${String(headers['sec-purpose'] ?? '')} ${String(headers.purpose ?? '')}`;
  if (method !== 'GET' || /prefetch|prerender/i.test(purpose)) return 'prefetch';
  if (headers['sec-fetch-site'] !== 'same-origin' || headers['sec-fetch-mode'] !== 'navigate')
    return 'not-a-click';
  if (BOTS.test(String(headers['user-agent'] ?? ''))) return 'bot';
  return 'counted';
}

/**
 * Sends a family to the place they picked (N7): directions to a shop or library, or the
 * seller's own page for the book. Reads one offer from PostgreSQL and never calls a provider.
 * No cookie, account, address or query string is read or stored; the click adds one to a
 * daily total for the place and book.
 */
@Controller('r')
export class RedirectController {
  private readonly logger = new Logger(RedirectController.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(MetricsService) private readonly metrics: MetricsService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ClientAddresses) private readonly addresses: ClientAddresses,
  ) {}

  /** GET /r/7f0c…?to=directions → 302 to the destination. */
  @Get(':offerId')
  async go(
    @Param('offerId') offerId: string,
    @Query() query: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    // The destination must not learn which book page (with the family's PIN code) sent them.
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Robots-Tag', 'noindex, nofollow');

    const id = z.uuid().safeParse(offerId);
    const to = outboundQuerySchema.safeParse(query);
    const offer = id.success ? await findOutboundOffer(this.database.db, id.data) : null;
    if (!offer || !offer.live) {
      this.metrics.outbound.inc({ action: 'none', destination: 'gone', counted: 'no' });
      await reply.redirect(this.onSite(offerGonePath(offer?.workSlug)), 302);
      return;
    }

    const target = { offerUrl: offer.url, provider: offer.provider };
    const action = (to.success ? to.data.to : undefined) ?? defaultAction(target);
    const destination = outboundDestination(target, action);
    let decision = countDecision(request.method, request.headers);
    if (decision === 'counted') decision = await this.abuseCheck(request, offer.id);
    if (decision === 'counted') {
      await this.count({ providerId: offer.providerId, editionId: offer.editionId, action });
    }
    this.metrics.outbound.inc({
      action,
      destination: destination.kind,
      counted: decision === 'counted' ? 'yes' : 'no',
    });
    await reply.redirect(this.onSite(destination.href), 302);
  }

  /** Our own paths become absolute on the website; other sites' addresses stay as they are. */
  private onSite(href: string): string {
    return href.startsWith('/') ? new URL(href, this.env.APP_URL).toString() : href;
  }

  /**
   * A shop's numbers should be families, not reloads or scripts (N8): the same address and
   * offer count once an hour, and one address at most OUTBOUND_PER_HOUR times. The address is
   * only a salted key that changes daily. If Redis cannot answer, the click is counted.
   */
  private async abuseCheck(
    request: FastifyRequest,
    offerId: string,
  ): Promise<'counted' | 'repeat' | 'limit'> {
    try {
      const key = await this.addresses.keyFor(request);
      const first = await withTimeout(
        this.redis.set(outboundSeenKey(key, offerId), '1', 'EX', OUTBOUND_REPEAT_SECONDS, 'NX'),
        COUNT_TIMEOUT_MS,
      );
      if (first === null) return 'repeat';
      return (await this.limiter.hit(OUTBOUND_PER_HOUR, key)) ? 'limit' : 'counted';
    } catch (error) {
      this.logger.warn(`Click limits not checked: ${(error as Error).message}`);
      return 'counted';
    }
  }

  /** A count that cannot be recorded never holds up the family. */
  private async count(click: Parameters<typeof countOutbound>[1]): Promise<void> {
    try {
      await withTimeout(countOutbound(this.redis, click), COUNT_TIMEOUT_MS);
    } catch (error) {
      this.logger.warn(`Click not counted: ${(error as Error).message}`);
    }
  }
}
