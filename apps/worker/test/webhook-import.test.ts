import {
  createDatabase,
  createWebhookEndpoint,
  getWebhookDelivery,
  listProviderOffers,
  recordWebhookDelivery,
  runMigrations,
  upsertBook,
  upsertProviders,
  type Database,
} from '@booknearbuy/server';
import { startPostgres } from '@booknearbuy/server/testing';
import { ENRICH_ISBN_JOB, type WebhookPayload } from '@booknearbuy/shared';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebhookImporter } from '../src/offers/webhook.importer.js';

const MATILDA = '9780141365466';
const UNKNOWN = '9780000000002';

function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

function fakeQueue() {
  const jobs: { name: string; data: unknown }[] = [];
  const queue = {
    getJob: async () => undefined,
    addBulk: async (items: { name: string; data: unknown }[]) => {
      jobs.push(...items);
      return [];
    },
  };
  return { jobs, queue: queue as unknown as Queue };
}

describe('partner webhook messages', () => {
  let postgres: StartedPostgreSqlContainer;
  let database: Database;
  const catalog = fakeQueue();
  let importer: WebhookImporter;
  let shopId: string;
  let endpointId: string;

  const receive = async (eventId: string, occurredAt: Date, offers: WebhookPayload['offers']) => {
    const payload: WebhookPayload = {
      eventId,
      event: 'offers.updated',
      occurredAt: occurredAt.toISOString(),
      offers,
    };
    const { delivery } = await recordWebhookDelivery(database.db, {
      endpointId,
      providerId: shopId,
      eventId,
      occurredAt,
      payload,
      offersTotal: offers.length,
    });
    await importer.process({ deliveryId: delivery.id });
    return must(await getWebhookDelivery(database.db, delivery.id));
  };
  const offer = (pricePaise: number, extra: Partial<WebhookPayload['offers'][number]> = {}) => ({
    isbn: MATILDA,
    type: 'new' as const,
    pricePaise,
    depositPaise: null,
    rentalDays: null,
    condition: null,
    copies: 2,
    inStock: true,
    note: null,
    url: null,
    ...extra,
  });
  const matilda = async () =>
    must((await listProviderOffers(database.db, shopId, { page: 1 })).offers[0], 'offer');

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
      editions: [{ sourceRef: 'm', isbn13: MATILDA, language: 'en' }],
    });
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
    shopId = must(
      (await database.pool.query<{ id: string }>('select id from providers')).rows[0],
    ).id;
    endpointId = (await createWebhookEndpoint(db, shopId, null)).id;
    importer = new WebhookImporter(database, catalog.queue);
  });

  afterAll(async () => {
    await database?.close();
    await postgres?.stop();
  });

  const at = (minute: number) => new Date(Date.UTC(2026, 11, 12, 10, minute));

  it('saves offers with source webhook, dated when the partner says, later entry winning', async () => {
    const result = await receive('e1', at(10), [
      offer(25_000),
      offer(29_900),
      { ...offer(19_900), isbn: UNKNOWN },
      { ...offer(100), isbn: 'not-an-isbn' },
    ]);
    expect(result).toMatchObject({ status: 'done', added: 1, waiting: 1, failed: 1, older: 0 });
    expect(result.problems.map((p) => p.index)).toEqual([1, 2, 3]);
    expect(await matilda()).toMatchObject({
      pricePaise: 29_900,
      source: 'webhook',
      sourceUpdatedAt: at(10).toISOString(),
    });
    expect(catalog.jobs).toEqual([
      expect.objectContaining({
        name: ENRICH_ISBN_JOB,
        data: expect.objectContaining({ isbn13: UNKNOWN }),
      }),
    ]);
  });

  it('a message that arrives late changes nothing newer', async () => {
    await receive('e2', at(20), [offer(31_000)]);
    const late = await receive('e3', at(15), [offer(1_000)]);
    expect(late).toMatchObject({ status: 'done', added: 0, updated: 0, older: 1 });
    expect(await matilda()).toMatchObject({
      pricePaise: 31_000,
      lastVerifiedAt: at(20).toISOString(),
    });
  });

  it('processes a delivery once, even if the job runs twice', async () => {
    const result = await receive('e4', at(30), [offer(32_000)]);
    expect(result.updated).toBe(1);
    expect(await importer.process({ deliveryId: result.id })).toMatchObject({ updated: 0 });
  });
});
