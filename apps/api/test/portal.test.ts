import 'reflect-metadata';
import {
  apiEnvSchema,
  createAccount,
  createDatabase,
  createMemoryStorage,
  createSession,
  hashPassword,
  loadEnv,
  markEmailVerified,
  runMigrations,
  searchPlacesByName,
  setEditor,
  upsertBook,
  upsertPincodes,
  upsertProviders,
  type Database,
} from '@booknearbuy/server';
import {
  startPostgres,
  startRedis,
  TEST_ADMIN_TOKEN,
  TEST_STORAGE_ENV,
} from '@booknearbuy/server/testing';
import {
  CATALOG_QUEUE,
  SESSION_COOKIE,
  accountExportSchema,
  offerListResponseSchema,
  portalResponseSchema,
  outboundReportSchema,
  saveOfferResponseSchema,
  stockImportListSchema,
  stockImportSchema,
} from '@booknearbuy/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

/** A value the test expects to exist; fails the test with a clear message if it does not. */
function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}

const APP_URL = 'http://localhost:3000';
const MATILDA = '9780141365466';
const UNKNOWN = '9780000000002';

describe('shop and library portal: /api/v1/portal, /api/v1/admin/claims', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedRedisContainer;
  let database: Database;
  let app: NestFastifyApplication;
  let catalog: Queue;
  let owner = '';
  let stranger = '';
  let editor = '';
  let shopId = '';
  const storage = createMemoryStorage();

  async function signedIn(email: string, makeEditor = false): Promise<string> {
    const account = await createAccount(database.db, {
      email,
      passwordHash: await hashPassword('a long enough password'),
      termsVersion: 'test',
    });
    if (!account) throw new Error('no account');
    await markEmailVerified(database.db, account.id);
    if (makeEditor) await setEditor(database.db, email, true);
    return (await createSession(database.db, account.id)).token;
  }

  beforeAll(async () => {
    [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    await upsertBook(database.db, {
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
    await upsertPincodes(database.db, [
      {
        pincode: '440010',
        place: 'Dharampeth',
        district: 'Nagpur',
        state: 'Maharashtra',
        lat: 21.139,
        lng: 79.064,
      },
    ]);
    await upsertProviders(
      database.db,
      [
        {
          source: 'osm',
          sourceRef: 'node/1',
          name: 'Ruled Margin Books',
          kind: 'bookstore',
          lat: 21.14,
          lng: 79.065,
          address: null,
          area: 'Dharampeth',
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
    shopId = must((await searchPlacesByName(database.db, 'Ruled Margin'))[0]).id;

    const env = loadEnv(apiEnvSchema, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redis.getConnectionUrl(),
      API_PORT: '3001',
      ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
      APP_URL,
      ...TEST_STORAGE_ENV,
    });
    app = await createApp(env, { storage });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    catalog = new Queue(CATALOG_QUEUE, { connection: { url: redis.getConnectionUrl() } });
    owner = await signedIn('owner@example.com');
    stranger = await signedIn('stranger@example.com');
    editor = await signedIn('editor@example.com', true);
  });

  afterAll(async () => {
    await catalog?.close();
    await app?.close();
    await database?.close();
    await Promise.all([postgres?.stop(), redis?.stop()]);
  });

  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    session?: string,
    payload?: object,
    origin = APP_URL,
  ) =>
    app.inject({
      method,
      url: `/api/v1/${url}`,
      headers: {
        origin,
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: `${SESSION_COOKIE}=${session}` } : {}),
      },
      payload,
    });

  const offer = { isbn: '978-0-14-136546-6', type: 'new', pricePaise: 29_900, copies: 2 };

  it('needs a signed-in account, and offers only places you manage', async () => {
    expect((await call('GET', 'portal')).statusCode).toBe(401);
    const empty = portalResponseSchema.parse((await call('GET', 'portal', owner)).json());
    expect(empty).toEqual({ places: [], claims: [] });
    // Before a claim is approved the place answers as if it did not exist.
    const response = await call('POST', `portal/places/${shopId}/offers`, owner, offer);
    expect(response.statusCode).toBe(404);
  });

  it('finds a place by name, takes a claim, and waits for an editor', async () => {
    const found = await call('GET', 'portal/places?q=ruled&pincode=440010', owner);
    expect(found.json().places.map((p: { name: string }) => p.name)).toEqual([
      'Ruled Margin Books',
    ]);

    const fromElsewhere = await call(
      'POST',
      'portal/claims',
      owner,
      { providerId: shopId, role: 'Owner' },
      'https://evil.example',
    );
    expect(fromElsewhere.statusCode).toBe(403);

    const claim = await call('POST', 'portal/claims', owner, { providerId: shopId, role: 'Owner' });
    expect(claim.statusCode).toBe(201);
    expect(claim.json()).toMatchObject({ status: 'pending', placeName: 'Ruled Margin Books' });

    // Not an editor: no queue, no decision.
    expect((await call('GET', 'admin/claims', owner)).statusCode).toBe(403);
    const queue = await call('GET', 'admin/claims', editor);
    expect(queue.json().claims).toHaveLength(1);
    expect(queue.json().claims[0]).toMatchObject({ accountEmail: 'owner@example.com' });

    const approved = await call('POST', `admin/claims/${claim.json().id}`, editor, {
      decision: 'approve',
    });
    expect(approved.statusCode).toBe(201);
    expect(approved.json().status).toBe('approved');
    const again = await call('POST', `admin/claims/${claim.json().id}`, editor, {
      decision: 'approve',
    });
    expect(again.statusCode).toBe(409);

    const portal = portalResponseSchema.parse((await call('GET', 'portal', owner)).json());
    expect(portal.places.map((p) => p.name)).toEqual(['Ruled Margin Books']);
  });

  it('saves an offer by ISBN, then changes, confirms and deletes it', async () => {
    const saved = await call('POST', `portal/places/${shopId}/offers`, owner, offer);
    expect(saved.statusCode).toBe(201);
    const body = saveOfferResponseSchema.parse(saved.json());
    if (body.status !== 'saved') throw new Error('not saved');
    expect(body.offer).toMatchObject({ title: 'Matilda', isbn13: MATILDA, pricePaise: 29_900 });

    // Saving the same edition and type again updates the one offer.
    const resaved = await call('POST', `portal/places/${shopId}/offers`, owner, {
      ...offer,
      pricePaise: 27_500,
    });
    expect(resaved.statusCode).toBe(200);

    const id = body.offer.id;
    const out = await call('PATCH', `portal/places/${shopId}/offers/${id}`, owner, {
      inStock: false,
    });
    expect(out.json().offer).toMatchObject({ inStock: false, pricePaise: 27_500 });
    // Someone else cannot touch it, even knowing both ids.
    const theirs = await call('PATCH', `portal/places/${shopId}/offers/${id}`, stranger, {
      inStock: true,
    });
    expect(theirs.statusCode).toBe(404);

    const confirmed = await call('POST', `portal/places/${shopId}/offers/confirm`, owner);
    expect(confirmed.json()).toEqual({ confirmed: 1 });

    const list = offerListResponseSchema.parse(
      (await call('GET', `portal/places/${shopId}/offers?q=matil`, owner)).json(),
    );
    expect(list.total).toBe(1);

    expect((await call('DELETE', `portal/places/${shopId}/offers/${id}`, owner)).statusCode).toBe(
      204,
    );
    expect((await call('DELETE', `portal/places/${shopId}/offers/${id}`, owner)).statusCode).toBe(
      404,
    );
  });

  it('keeps a link to the book on the shop site, and shows families sent there (N7)', async () => {
    const saved = await call('POST', `portal/places/${shopId}/offers`, owner, {
      ...offer,
      type: 'used',
      condition: 'good',
      url: 'https://shop.example/matilda',
    });
    const body = saveOfferResponseSchema.parse(saved.json());
    if (body.status !== 'saved') throw new Error('not saved');
    expect(body.offer.url).toBe('https://shop.example/matilda');
    const cleared = await call('PATCH', `portal/places/${shopId}/offers/${body.offer.id}`, owner, {
      url: '',
    });
    expect(cleared.json().offer.url).toBeNull();
    const bad = await call('POST', `portal/places/${shopId}/offers`, owner, {
      ...offer,
      url: 'javascript:alert(1)',
    });
    expect(bad.statusCode).toBe(400);

    await database.pool.query(
      `insert into outbound_daily select current_date, $1, edition_id, 'directions', 4
       from offers where id = $2`,
      [shopId, body.offer.id],
    );
    const visits = outboundReportSchema.parse(
      (await call('GET', `portal/places/${shopId}/visits`, owner)).json(),
    );
    expect(visits).toMatchObject({ days: 30, directions: 4, website: 0 });
    expect(visits.books).toEqual([expect.objectContaining({ title: 'Matilda', clicks: 4 })]);
    expect((await call('GET', `portal/places/${shopId}/visits`, stranger)).statusCode).toBe(404);
    await call('DELETE', `portal/places/${shopId}/offers/${body.offer.id}`, owner);
  });

  it('checks offers before saving them', async () => {
    const url = `portal/places/${shopId}/offers`;
    expect((await call('POST', url, owner, { ...offer, isbn: '9780141365467' })).statusCode).toBe(
      400,
    );
    const rental = await call('POST', url, owner, { ...offer, type: 'rent' });
    expect(rental.statusCode).toBe(400);
    expect(rental.json().problems[0].field).toBe('rentalDays');
    expect((await call('POST', url, owner, { ...offer, pricePaise: 12.5 })).statusCode).toBe(400);
  });

  it('looks up a book we do not have yet, once', async () => {
    const url = `portal/places/${shopId}/offers`;
    const first = await call('POST', url, owner, { ...offer, isbn: UNKNOWN });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({ status: 'looking-up', isbn13: UNKNOWN });
    await call('POST', url, owner, { ...offer, isbn: UNKNOWN });
    const jobs = await catalog.getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.filter((j) => j.data.isbn13 === UNKNOWN)).toHaveLength(1);
  });

  it('adds a new place through a claim, and includes it in the data download', async () => {
    const claim = await call('POST', 'portal/claims', stranger, {
      role: 'Runs the stall',
      place: {
        name: 'Pustak Kona',
        kind: 'stall',
        address: 'Near Shankar Nagar Square',
        pincode: '440010',
      },
    });
    expect(claim.statusCode).toBe(201);
    const rejected = await call('POST', `admin/claims/${claim.json().id}`, editor, {
      decision: 'reject',
      reason: 'Could not reach the stall by phone.',
    });
    expect(rejected.json()).toMatchObject({ status: 'rejected' });

    const download = accountExportSchema.parse(
      (await call('GET', 'account/export', stranger)).json(),
    );
    expect(download.placeClaims.map((c) => [c.placeName, c.status, c.reason])).toEqual([
      ['Pustak Kona', 'rejected', 'Could not reach the stall by phone.'],
    ]);
    const ownerDownload = accountExportSchema.parse(
      (await call('GET', 'account/export', owner)).json(),
    );
    expect(ownerDownload.managedPlaces).toEqual([{ name: 'Ruled Margin Books', role: 'owner' }]);
  });

  it('takes a stock file, keeps it, and queues it for the worker', async () => {
    const upload = (body: string | Buffer, type: string, session = owner, query = '') =>
      app.inject({
        method: 'POST',
        url: `/api/v1/portal/places/${shopId}/imports?name=stock.csv${query}`,
        headers: { origin: APP_URL, 'content-type': type, cookie: `${SESSION_COOKIE}=${session}` },
        payload: body,
      });
    const csv = `ISBN,Price\n${MATILDA},299\n`;

    expect((await upload(csv, 'text/csv', stranger)).statusCode).toBe(404);
    expect((await upload('{}', 'application/json')).statusCode).toBe(415);
    const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    expect((await upload(Buffer.from('not a workbook'), xlsx)).statusCode).toBe(415);

    const response = await upload(csv, 'text/csv', owner, '&fullStock=true');
    expect(response.statusCode).toBe(202);
    const created = stockImportSchema.parse(response.json());
    expect(created).toMatchObject({ status: 'queued', fileType: 'csv', fullStock: true });
    expect(storage.keys().filter((k) => k.startsWith('stock/'))).toHaveLength(1);
    const job = await catalog.getJob(`stock-${created.id}`);
    expect(job?.data).toEqual({ importId: created.id });

    const list = await call('GET', `portal/places/${shopId}/imports`, owner);
    expect(stockImportListSchema.parse(list.json()).imports.map((i) => i.id)).toEqual([created.id]);
    expect((await call('GET', `portal/places/${shopId}/imports`, stranger)).statusCode).toBe(404);
  });
});
