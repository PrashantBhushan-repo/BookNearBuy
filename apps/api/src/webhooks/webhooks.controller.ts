import {
  checkWebhookSignature,
  deriveWebhookSecret,
  getWebhookEndpoint,
  recordWebhookDelivery,
  type ApiEnv,
  type Database,
} from '@booknearbuy/server';
import {
  PROCESS_WEBHOOK_JOB,
  WEBHOOKS_QUEUE,
  WEBHOOK_HEADERS,
  WEBHOOK_TOLERANCE_SECONDS,
  webhookPayloadSchema,
  type WebhookAccepted,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Body,
  Controller,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { API_ENV, DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';

/** How long Redis remembers an event id; the database remembers it for good. */
const SEEN_SECONDS = 24 * 60 * 60;

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Signed messages from partners' systems (N4). No session: the signature is the proof. The
 * request does as little as possible (check, record, queue, answer 202); the worker saves the
 * offers, so a partner sending many messages never waits on the database writes.
 */
@Controller('webhooks')
export class WebhooksController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @InjectQueue(WEBHOOKS_QUEUE) private readonly queue: Queue,
  ) {}

  @Post('offers/:endpointId')
  async receive(
    @Param('endpointId') rawId: string,
    @Req() request: FastifyRequest & { rawBody?: Buffer },
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<WebhookAccepted> {
    const endpointId = z.uuid().safeParse(rawId);
    const endpoint = endpointId.success
      ? await getWebhookEndpoint(this.database.db, endpointId.data)
      : null;
    if (!endpoint) throw new NotFoundException('No such webhook address');
    if (!request.rawBody) {
      throw new UnsupportedMediaTypeException('Send the message as JSON (application/json)');
    }

    // The signature is checked before the body is trusted for anything.
    const secret = deriveWebhookSecret(
      this.env.WEBHOOK_SIGNING_KEY,
      endpoint.id,
      endpoint.secretVersion,
    );
    const now = new Date();
    const check = checkWebhookSignature(
      secret,
      header(request, WEBHOOK_HEADERS.timestamp),
      header(request, WEBHOOK_HEADERS.signature),
      request.rawBody,
      now,
    );
    if (check === 'missing') {
      throw new UnauthorizedException(
        `Send ${WEBHOOK_HEADERS.timestamp} and ${WEBHOOK_HEADERS.signature} headers`,
      );
    }
    if (check === 'stale') {
      throw new UnauthorizedException(
        `The timestamp is more than ${WEBHOOK_TOLERANCE_SECONDS / 60} minutes from our clock`,
      );
    }
    if (check === 'mismatch') throw new UnauthorizedException('The signature does not match');

    const payload = validate(webhookPayloadSchema, body);
    const occurredAt = new Date(payload.occurredAt);
    if (occurredAt.getTime() > now.getTime() + WEBHOOK_TOLERANCE_SECONDS * 1000) {
      throw new BadRequestException('occurredAt is in the future');
    }

    // A repeat is cheap to spot in Redis; the database's unique key is the lasting guard.
    const seenKey = `webhook:seen:${endpoint.id}:${payload.eventId}`;
    const seen = await this.redis.get(seenKey);
    if (seen) {
      reply.status(HttpStatus.OK);
      return { status: 'duplicate', deliveryId: seen };
    }
    const { delivery, created } = await recordWebhookDelivery(this.database.db, {
      endpointId: endpoint.id,
      providerId: endpoint.providerId,
      eventId: payload.eventId,
      occurredAt: occurredAt > now ? now : occurredAt,
      payload,
      offersTotal: payload.offers.length,
    });
    // Also for a repeat still queued: if queueing failed the first time, this fixes it, and
    // the fixed job id makes it a no-op otherwise.
    if (created || delivery.status === 'queued') {
      await this.queue.add(
        PROCESS_WEBHOOK_JOB,
        { deliveryId: delivery.id },
        { jobId: `webhook-${delivery.id}` },
      );
    }
    await this.redis.set(seenKey, delivery.id, 'EX', SEEN_SECONDS);
    reply.status(created ? HttpStatus.ACCEPTED : HttpStatus.OK);
    return { status: created ? 'accepted' : 'duplicate', deliveryId: delivery.id };
  }
}
