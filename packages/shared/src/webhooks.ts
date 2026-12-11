import { z } from 'zod';
import { offerInputSchema } from './offers.js';

/**
 * Partner webhooks (N4): a shop's own system tells us about stock and price changes as they
 * happen. Every message is signed with the place's secret; see docs/WEBHOOKS.md.
 */
export const WEBHOOKS_QUEUE = 'webhooks';
export const PROCESS_WEBHOOK_JOB = 'process-webhook';
export const processWebhookJobSchema = z.object({ deliveryId: z.uuid() });
export type ProcessWebhookJob = z.infer<typeof processWebhookJobSchema>;

/** Request headers a partner sends. */
export const WEBHOOK_HEADERS = {
  /** Unix time in seconds when the message was signed. */
  timestamp: 'x-bnb-timestamp',
  /** `v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`. */
  signature: 'x-bnb-signature',
} as const;

/** A signature older (or newer) than this is refused, so a captured message cannot be replayed. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const WEBHOOK_MAX_OFFERS = 500;
export const WEBHOOK_MAX_BYTES = 1024 * 1024;

export const WEBHOOK_EVENTS = ['offers.updated'] as const;

export const webhookPayloadSchema = z.object({
  /** The partner's id for this message; sending it again is safe (it is ignored). */
  eventId: z.string().trim().min(1).max(100),
  event: z.enum(WEBHOOK_EVENTS),
  /** When the partner's data was true. An older message never overwrites a newer one. */
  occurredAt: z.iso.datetime({ offset: true }),
  offers: z.array(offerInputSchema).min(1).max(WEBHOOK_MAX_OFFERS),
});
export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

export const webhookAcceptedSchema = z.object({
  status: z.enum(['accepted', 'duplicate']),
  deliveryId: z.uuid(),
});
export type WebhookAccepted = z.infer<typeof webhookAcceptedSchema>;

export const WEBHOOK_DELIVERY_STATUSES = ['queued', 'running', 'done', 'failed'] as const;

export const webhookProblemSchema = z.object({
  /** Position in the `offers` array, counted from 0. */
  index: z.number().int(),
  isbn: z.string().nullable(),
  message: z.string(),
});
export type WebhookProblem = z.infer<typeof webhookProblemSchema>;

export const webhookDeliverySchema = z.object({
  id: z.uuid(),
  eventId: z.string(),
  status: z.enum(WEBHOOK_DELIVERY_STATUSES),
  offersTotal: z.number().int(),
  added: z.number().int(),
  updated: z.number().int(),
  /** Offers skipped because we already had newer news about them. */
  older: z.number().int(),
  waiting: z.number().int(),
  failed: z.number().int(),
  problems: z.array(webhookProblemSchema),
  occurredAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

/** What the portal shows a place's manager. */
export const webhookEndpointSchema = z.object({
  id: z.uuid(),
  url: z.url(),
  secret: z.string(),
  secretVersion: z.number().int(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().nullable(),
});
export type WebhookEndpoint = z.infer<typeof webhookEndpointSchema>;

export const webhookSettingsSchema = z.object({
  endpoint: webhookEndpointSchema.nullable(),
  deliveries: z.array(webhookDeliverySchema),
});
export type WebhookSettings = z.infer<typeof webhookSettingsSchema>;
