import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertBook } from '../src/catalog/upsert-book.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { editionIdByIsbn, upsertOffers, type ResolvedOffer } from '../src/offers/offer-queries.js';
import {
  checkWebhookSignature,
  createWebhookEndpoint,
  deriveWebhookSecret,
  recordWebhookDelivery,
  rotateWebhookSecret,
  signWebhook,
} from '../src/offers/webhooks.js';
import { upsertProviders } from '../src/providers/provider-queries.js';
import { startPostgres } from '../src/testing/index.js';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const KEY = 'a-server-key-that-is-long-enough-for-tests';
const BODY = Buffer.from('{"eventId":"e1"}');

describe('webhook signatures', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const ts = Math.floor(now.getTime() / 1000);
  const secret = deriveWebhookSecret(KEY, 'endpoint-1', 1);

  it('derives one secret per endpoint and version, never the same twice', () => {
    expect(deriveWebhookSecret(KEY, 'endpoint-1', 1)).toBe(secret);
    expect(secret).toMatch(/^whsec_[\w-]{43}$/);
    expect(deriveWebhookSecret(KEY, 'endpoint-1', 2)).not.toBe(secret);
    expect(deriveWebhookSecret(KEY, 'endpoint-2', 1)).not.toBe(secret);
    expect(deriveWebhookSecret(`${KEY}!`, 'endpoint-1', 1)).not.toBe(secret);
  });

  it('accepts the right signature, also among several', () => {
    const signature = signWebhook(secret, ts, BODY);
    expect(checkWebhookSignature(secret, String(ts), signature, BODY, now)).toBe('ok');
    expect(
      checkWebhookSignature(secret, String(ts), `v1=${'0'.repeat(64)}, ${signature}`, BODY, now),
    ).toBe('ok');
  });

  it('refuses a changed body, a changed timestamp, another secret and missing headers', () => {
    const signature = signWebhook(secret, ts, BODY);
    const check = (t: string | undefined, s: string | undefined, body = BODY) =>
      checkWebhookSignature(secret, t, s, body, now);
    expect(check(String(ts), signature, Buffer.from('{"eventId":"e2"}'))).toBe('mismatch');
    expect(check(String(ts - 1), signature)).toBe('mismatch');
    expect(check(String(ts), signWebhook('whsec_other', ts, BODY))).toBe('mismatch');
    expect(check(String(ts), 'v1=short')).toBe('mismatch');
    expect(check(undefined, signature)).toBe('missing');
    expect(check(String(ts), undefined)).toBe('missing');
    expect(check('yesterday', signature)).toBe('missing');
  });

  it('refuses a message signed more than five minutes away from our clock', () => {
    const old = ts - 301;
    expect(
      checkWebhookSignature(secret, String(old), signWebhook(secret, old, BODY), BODY, now),
    ).toBe('stale');
    const ahead = ts + 301;
    expect(
      checkWebhookSignature(secret, String(ahead), signWebhook(secret, ahead, BODY), BODY, now),
    ).toBe('stale');
  });
});

describe('webhook records and out-of-order offers', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  let shopId: string;
  let matilda: string;

  const offer = (pricePaise: number): ResolvedOffer => ({
    editionId: matilda,
    type: 'new',
    pricePaise,
    depositPaise: null,
    rentalDays: null,
    condition: null,
    copies: 2,
    inStock: true,
    note: null,
    url: null,
  });
  const price = async () =>
    (
      await database.db.execute<{ price_paise: number }>(
        sql`select price_paise from offers where provider_id = ${shopId}`,
      )
    ).rows[0]?.price_paise;

  beforeAll(async () => {
    postgres = await startPostgres();
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    const { db } = database;
    await upsertBook(db, {
      source: 'test',
      sourceRef: 'm',
      title: 'Matilda',
      authors: ['Roald Dahl'],
      subjects: ['Juvenile fiction'],
      kind: 'fiction',
      age: { from: 8, to: 12, source: 'rule' },
      language: 'en',
      sourcePopularity: 10,
      editions: [{ sourceRef: 'm', isbn13: '9780141365466', language: 'en' }],
    });
    matilda = must(await editionIdByIsbn(db, '9780141365466'));
    await upsertProviders(
      db,
      [
        {
          source: 'osm',
          sourceRef: 'node/1',
          name: 'Ruled Margin Books',
          kind: 'bookstore',
          lat: 21.14,
          lng: 79.065,
          address: null,
          area: null,
          city: 'Nagpur',
          state: 'Maharashtra',
          pincode: null,
          phone: null,
          website: null,
          openingHours: null,
          sourceUpdatedAt: null,
        },
      ],
      new Date(),
    );
    shopId = must((await db.execute<{ id: string }>(sql`select id from providers`)).rows[0]).id;
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  it('an older message leaves a newer offer alone', async () => {
    const { db } = database;
    const t = (minutes: number) => new Date(Date.UTC(2026, 11, 12, 10, minutes));
    await upsertOffers(db, shopId, [offer(29_900)], 'webhook', t(10), { onlyIfNewer: true });
    const late = await upsertOffers(db, shopId, [offer(1_000)], 'webhook', t(5), {
      onlyIfNewer: true,
    });
    expect(late).toEqual([]);
    expect(await price()).toBe(29_900);
    const newer = await upsertOffers(db, shopId, [offer(31_000)], 'webhook', t(15), {
      onlyIfNewer: true,
    });
    expect(newer).toEqual([expect.objectContaining({ created: false, changed: true })]);
    expect(await price()).toBe(31_000);
  });

  it('keeps one endpoint per place, and a new version on rotation', async () => {
    const first = await createWebhookEndpoint(database.db, shopId, null);
    const again = await createWebhookEndpoint(database.db, shopId, null);
    expect(again.id).toBe(first.id);
    const rotated = must(await rotateWebhookSecret(database.db, shopId));
    expect(rotated).toMatchObject({ id: first.id, secretVersion: 2 });
    expect(rotated.rotatedAt).not.toBeNull();
  });

  it('records an event id once and returns the first delivery for a repeat', async () => {
    const endpoint = await createWebhookEndpoint(database.db, shopId, null);
    const input = {
      endpointId: endpoint.id,
      providerId: shopId,
      eventId: 'evt-1',
      occurredAt: new Date(),
      payload: { hello: 'world' },
      offersTotal: 1,
    };
    const first = await recordWebhookDelivery(database.db, input);
    const repeat = await recordWebhookDelivery(database.db, { ...input, offersTotal: 9 });
    expect(first.created).toBe(true);
    expect(repeat).toMatchObject({ created: false, delivery: { id: first.delivery.id } });
    expect(repeat.delivery.offersTotal).toBe(1);
  });
});
