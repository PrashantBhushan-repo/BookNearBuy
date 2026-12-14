import { ACTIVITY_STREAM, activityEventSchema } from '@booknearbuy/shared';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { SameSiteGuard } from '../auth/guards.js';
import { RateLimiter } from '../auth/rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { validate } from '../common/validate.js';
import { REDIS } from '../infrastructure/infrastructure.module.js';

/** Raw events kept at most this many; older ones are trimmed if the worker falls behind. */
const STREAM_MAX = 100_000;
const PER_MINUTE = { bucket: 'activity', max: 120, windowSeconds: 60 };

/**
 * Receives anonymous activity from the website. It stores only the event itself (type, book,
 * random visit id) in a Redis stream: no account, cookie or IP address. Browsers that send the
 * Global Privacy Control signal are not counted at all. Never fails loudly: activity is optional.
 */
@Controller('activity')
export class ActivityController {
  private readonly logger = new Logger(ActivityController.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ClientAddresses) private readonly addresses: ClientAddresses,
  ) {}

  @Post()
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async record(@Body() body: unknown, @Req() request: FastifyRequest): Promise<void> {
    if (request.headers['sec-gpc'] === '1') return;
    const event = validate(activityEventSchema, body);

    // The address becomes a salted key for the per-minute limit, forgotten when it ends.
    if (await this.limiter.hit(PER_MINUTE, await this.addresses.keyFor(request))) return;

    try {
      await this.redis.xadd(
        ACTIVITY_STREAM,
        'MAXLEN',
        '~',
        STREAM_MAX,
        '*',
        'type',
        event.type,
        'workId',
        event.workId,
        'visit',
        event.visit,
      );
    } catch (error) {
      this.logger.warn(`Activity not recorded: ${(error as Error).message}`);
    }
  }
}
