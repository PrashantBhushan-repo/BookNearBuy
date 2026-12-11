import {
  WEBHOOK_TOLERANCE_SECONDS,
  webhookProblemSchema,
  type WebhookDelivery,
  type WebhookProblem,
} from '@booknearbuy/shared';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import type * as schema from '../db/schema.js';

type Db = NodePgDatabase<typeof schema>;

/* ---------- Secrets and signatures ---------- */

/**
 * A place's signing secret: HMAC of the endpoint id and version under the server key. The same
 * inputs always give the same secret, so it is never stored; bumping the version replaces it.
 */
export function deriveWebhookSecret(serverKey: string, endpointId: string, version: number) {
  const digest = createHmac('sha256', serverKey).update(`${endpointId}:${version}`).digest();
  return `whsec_${digest.toString('base64url')}`;
}

/** `v1=<hex>` over "<timestamp>.<raw body>", the format partners send in x-bnb-signature. */
export function signWebhook(secret: string, timestamp: number | string, rawBody: Buffer | string) {
  const mac = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
  return `v1=${mac}`;
}

export type SignatureCheck = 'ok' | 'missing' | 'stale' | 'mismatch';

/**
 * Checks a message's signature. The timestamp is inside the signed text, so it cannot be
 * changed, and an old one is refused: a captured message cannot be sent again later.
 * Comparison takes the same time whatever the input, so it leaks nothing about the secret.
 */
export function checkWebhookSignature(
  secret: string,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  rawBody: Buffer,
  now: Date,
): SignatureCheck {
  if (!timestampHeader || !signatureHeader || !/^\d{1,12}$/.test(timestampHeader)) {
    return 'missing';
  }
  const age = Math.abs(now.getTime() / 1000 - Number(timestampHeader));
  if (age > WEBHOOK_TOLERANCE_SECONDS) return 'stale';
  const expected = Buffer.from(signWebhook(secret, timestampHeader, rawBody));
  // A partner may send several signatures during a secret change: "v1=..., v1=...".
  const matches = signatureHeader
    .split(',')
    .map((part) => Buffer.from(part.trim()))
    .some((given) => given.length === expected.length && timingSafeEqual(given, expected));
  return matches ? 'ok' : 'mismatch';
}

/* ---------- Endpoints ---------- */

export interface WebhookEndpointRow {
  id: string;
  providerId: string;
  secretVersion: number;
  createdAt: string;
  rotatedAt: string | null;
}

interface EndpointRecord extends Record<string, unknown> {
  id: string;
  provider_id: string;
  secret_version: number;
  created_at: string | Date;
  rotated_at: string | Date | null;
}

const toEndpoint = (r: EndpointRecord): WebhookEndpointRow => ({
  id: r.id,
  providerId: r.provider_id,
  secretVersion: r.secret_version,
  createdAt: new Date(r.created_at).toISOString(),
  rotatedAt: r.rotated_at ? new Date(r.rotated_at).toISOString() : null,
});

const ENDPOINT_COLUMNS = sql`id, provider_id, secret_version, created_at, rotated_at`;

export async function getWebhookEndpoint(db: Db, id: string): Promise<WebhookEndpointRow | null> {
  const result = await db.execute<EndpointRecord>(
    sql`select ${ENDPOINT_COLUMNS} from webhook_endpoints where id = ${id}`,
  );
  const row = result.rows[0];
  return row ? toEndpoint(row) : null;
}

export async function webhookEndpointForPlace(
  db: Db,
  providerId: string,
): Promise<WebhookEndpointRow | null> {
  const result = await db.execute<EndpointRecord>(
    sql`select ${ENDPOINT_COLUMNS} from webhook_endpoints where provider_id = ${providerId}`,
  );
  const row = result.rows[0];
  return row ? toEndpoint(row) : null;
}

/** One address per place; asking again returns the one it has. */
export async function createWebhookEndpoint(
  db: Db,
  providerId: string,
  accountId: string | null,
): Promise<WebhookEndpointRow> {
  await db.execute(sql`
    insert into webhook_endpoints (provider_id, account_id) values (${providerId}, ${accountId})
    on conflict (provider_id) do nothing`);
  const endpoint = await webhookEndpointForPlace(db, providerId);
  if (!endpoint) throw new Error('The webhook address was not saved');
  return endpoint;
}

/** A new secret; the old one stops working at once. */
export async function rotateWebhookSecret(
  db: Db,
  providerId: string,
): Promise<WebhookEndpointRow | null> {
  const result = await db.execute<EndpointRecord>(sql`
    update webhook_endpoints set secret_version = secret_version + 1, rotated_at = now()
    where provider_id = ${providerId}
    returning ${ENDPOINT_COLUMNS}`);
  const row = result.rows[0];
  return row ? toEndpoint(row) : null;
}

/* ---------- Deliveries ---------- */

interface DeliveryRecord extends Record<string, unknown> {
  id: string;
  event_id: string;
  status: WebhookDelivery['status'];
  offers_total: number;
  added: number;
  updated: number;
  older: number;
  waiting: number;
  failed: number;
  problems: unknown;
  occurred_at: string | Date;
  received_at: string | Date;
  finished_at: string | Date | null;
}

const problemsSchema = z.array(webhookProblemSchema).catch([]);

const toDelivery = (r: DeliveryRecord): WebhookDelivery => ({
  id: r.id,
  eventId: r.event_id,
  status: r.status,
  offersTotal: r.offers_total,
  added: r.added,
  updated: r.updated,
  older: r.older,
  waiting: r.waiting,
  failed: r.failed,
  problems: problemsSchema.parse(r.problems),
  occurredAt: new Date(r.occurred_at).toISOString(),
  receivedAt: new Date(r.received_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
});

const DELIVERY_COLUMNS = sql`id, event_id, status, offers_total, added, updated, older, waiting,
  failed, problems, occurred_at, received_at, finished_at`;

/**
 * Records a message once per endpoint and event id. `created` is false for a repeat, which
 * then returns the first delivery (so the caller can answer "duplicate" with its id).
 */
export async function recordWebhookDelivery(
  db: Db,
  input: {
    endpointId: string;
    providerId: string;
    eventId: string;
    occurredAt: Date;
    payload: unknown;
    offersTotal: number;
  },
): Promise<{ delivery: WebhookDelivery; created: boolean }> {
  const inserted = await db.execute<DeliveryRecord>(sql`
    insert into webhook_deliveries
      (endpoint_id, provider_id, event_id, occurred_at, payload, offers_total)
    values (${input.endpointId}, ${input.providerId}, ${input.eventId},
      ${input.occurredAt.toISOString()}::timestamptz, ${JSON.stringify(input.payload)}::jsonb,
      ${input.offersTotal})
    on conflict (endpoint_id, event_id) do nothing
    returning ${DELIVERY_COLUMNS}`);
  const row = inserted.rows[0];
  if (row) return { delivery: toDelivery(row), created: true };
  const existing = await db.execute<DeliveryRecord>(sql`
    select ${DELIVERY_COLUMNS} from webhook_deliveries
    where endpoint_id = ${input.endpointId} and event_id = ${input.eventId}`);
  const first = existing.rows[0];
  if (!first) throw new Error('The webhook delivery was not saved');
  return { delivery: toDelivery(first), created: false };
}

/** One delivery with what the worker needs: the place and the message itself. */
export async function getWebhookDelivery(
  db: Db,
  id: string,
): Promise<(WebhookDelivery & { providerId: string; payload: unknown }) | null> {
  const result = await db.execute<DeliveryRecord & { provider_id: string; payload: unknown }>(
    sql`select ${DELIVERY_COLUMNS}, provider_id, payload from webhook_deliveries where id = ${id}`,
  );
  const row = result.rows[0];
  return row ? { ...toDelivery(row), providerId: row.provider_id, payload: row.payload } : null;
}

export async function listWebhookDeliveries(
  db: Db,
  providerId: string,
  limit = 10,
): Promise<WebhookDelivery[]> {
  const result = await db.execute<DeliveryRecord>(sql`
    select ${DELIVERY_COLUMNS} from webhook_deliveries where provider_id = ${providerId}
    order by received_at desc limit ${limit}`);
  return result.rows.map(toDelivery);
}

export async function markWebhookDeliveryRunning(db: Db, id: string): Promise<void> {
  await db.execute(sql`update webhook_deliveries set status = 'running' where id = ${id}`);
}

export interface WebhookDeliveryResult {
  added: number;
  updated: number;
  older: number;
  waiting: number;
  failed: number;
  problems: WebhookProblem[];
}

export async function finishWebhookDelivery(
  db: Db,
  id: string,
  result: WebhookDeliveryResult,
  status: 'done' | 'failed' = 'done',
): Promise<void> {
  await db.execute(sql`
    update webhook_deliveries set status = ${status}, added = ${result.added},
      updated = ${result.updated}, older = ${result.older}, waiting = ${result.waiting},
      failed = ${result.failed}, problems = ${JSON.stringify(result.problems.slice(0, 200))}::jsonb,
      finished_at = now()
    where id = ${id}`);
}
