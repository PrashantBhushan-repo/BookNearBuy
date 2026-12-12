import { randomUUID } from 'node:crypto';
import {
  countExperiment,
  countOutbound,
  editionIdByIsbn,
  outboundReport,
  createDatabase,
  createRedis,
  savedExperimentDays,
  relatedBooks,
  runMigrations,
  trendingBooks,
  upsertBook,
  type Database,
} from '@booknearbuy/server';
import { startPostgres, startRedis } from '@booknearbuy/server/testing';
import { ACTIVITY_STREAM } from '@booknearbuy/shared';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { StartedRedisContainer } from '@testcontainers/redis';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ActivityAggregator, CONSUMER_GROUP } from '../src/activity/aggregator.js';
import { flushExperiments } from '../src/activity/experiments.js';
import { flushOutbound } from '../src/activity/outbound.js';

describe('anonymous activity counts', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let database: Database;
  let redis: Redis;
  let aggregator: ActivityAggregator;
  const ids: Record<string, string> = {};

  const addBook = async (key: string, title: string, ages: [number, number]) => {
    const result = await upsertBook(database.db, {
      source: 'test',
      sourceRef: key,
      title,
      authors: [],
      subjects: [],
      kind: 'fiction',
      age: { from: ages[0], to: ages[1], source: 'rule' },
      language: 'en',
      editions: [],
    });
    ids[key] = result.workId;
  };
  const send = (type: string, workId: string, visit: string) =>
    redis.xadd(ACTIVITY_STREAM, '*', 'type', type, 'workId', workId, 'visit', visit);

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([startPostgres(), startRedis()]);
    await runMigrations(postgres.getConnectionUri());
    database = createDatabase(postgres.getConnectionUri());
    redis = createRedis(redisContainer.getConnectionUrl());
    aggregator = new ActivityAggregator(redis, database);
    await addBook('matilda', 'Matilda', [7, 11]);
    await addBook('bfg', 'The BFG', [7, 11]);
    await addBook('charlie', 'Charlie and the Chocolate Factory', [7, 11]);
    await addBook('hunger', 'The Hunger Games', [12, 14]);
  });

  afterAll(async () => {
    redis?.disconnect();
    await database?.close();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('counts views and search clicks per book, then deletes the raw events', async () => {
    const visitA = randomUUID();
    const visitB = randomUUID();
    const visitC = randomUUID();
    await send('book-view', ids.matilda ?? '', visitA);
    await send('book-view', ids.bfg ?? '', visitA);
    await send('search-click', ids.bfg ?? '', visitB);
    await send('book-view', ids.bfg ?? '', visitB);
    await send('book-view', ids.matilda ?? '', visitB);
    await send('book-view', ids.hunger ?? '', visitC);
    await send('book-view', ids.matilda ?? '', visitC);
    await redis.xadd(
      ACTIVITY_STREAM,
      '*',
      'type',
      'book-view',
      'workId',
      'not-a-uuid',
      'visit',
      visitA,
    );
    await send('book-view', randomUUID(), visitA); // a book that does not exist

    const summary = await aggregator.run();

    expect(summary).toMatchObject({ events: 8, ignored: 1 });
    const { rows } = await database.pool.query(
      'select w.title, s.views, s.search_clicks from book_daily_stats s join works w on w.id = s.work_id order by w.title',
    );
    expect(rows).toEqual([
      { title: 'Matilda', views: 3, search_clicks: 0 },
      { title: 'The BFG', views: 2, search_clicks: 1 },
      { title: 'The Hunger Games', views: 1, search_clicks: 0 },
    ]);
    expect(await redis.xlen(ACTIVITY_STREAM)).toBe(0);
  });

  it('counts books opened in the same visit as pairs, and keeps no person in the database', async () => {
    const { rows } = await database.pool.query(
      'select together from book_pairs order by together desc',
    );
    // Matilda + BFG in two visits; Hunger Games + Matilda in one.
    expect(rows.map((r) => r.together)).toEqual([2, 1]);
    const columns = await database.pool.query(
      `select column_name from information_schema.columns where table_name in ('book_pairs', 'book_daily_stats')`,
    );
    expect(columns.rows.map((r) => r.column_name)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/visit|account|user|child|ip/)]),
    );
  });

  it('forgets a visit after 30 minutes', async () => {
    const keys = await redis.keys('visit:*');
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const ttl = await redis.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(30 * 60);
    }
  });

  it('recommends only books seen together at least twice, at overlapping ages', async () => {
    const related = await relatedBooks(database.db, ids.matilda ?? '');
    // The BFG: twice together. The Hunger Games: only once, and for older readers anyway.
    expect(related.map((b) => b.title)).toEqual(['The BFG']);
  });

  it('lists the most opened books, filtered by age', async () => {
    const all = await trendingBooks(database.db, { days: 7, limit: 10 });
    // A search click counts double: The BFG (2 views + 1 click = 4) beats Matilda (3 views).
    expect(all.map((b) => b.title)).toEqual(['The BFG', 'Matilda', 'The Hunger Games']);
    const forEight = await trendingBooks(database.db, { age: 8, days: 7, limit: 10 });
    expect(forEight.map((b) => b.title)).not.toContain('The Hunger Games');
  });

  it('counts an event read before a crash exactly once on the next run', async () => {
    const visit = randomUUID();
    await send('book-view', ids.charlie ?? '', visit);
    // Read without acknowledging, as if the worker crashed before saving.
    await redis.xreadgroup(
      'GROUP',
      CONSUMER_GROUP,
      'aggregator-1',
      'COUNT',
      10,
      'STREAMS',
      ACTIVITY_STREAM,
      '>',
    );

    const summary = await aggregator.run();
    expect(summary.events).toBe(1);
    expect((await aggregator.run()).events).toBe(0);
    const { rows } = await database.pool.query(
      'select views from book_daily_stats where work_id = $1',
      [ids.charlie],
    );
    expect(rows).toEqual([{ views: 1 }]);
  });

  it('copies experiment totals to PostgreSQL, again and again without double counting', async () => {
    const now = new Date('2026-12-11T10:00:00Z');
    const shown = { experiment: 'popular-ranker', variant: 'r5', what: 'impressions' as const };
    await countExperiment(redis, [shown, shown, { ...shown, variant: 'r2' }], now);
    await countExperiment(redis, [{ ...shown, what: 'clicks' }], now);

    expect(await flushExperiments(redis, database, now)).toEqual({ rows: 2 });
    await flushExperiments(redis, database, now); // a second copy changes nothing
    expect(await savedExperimentDays(database.db)).toEqual([
      { day: '2026-12-11', experiment: 'popular-ranker', variant: 'r2', impressions: 1, clicks: 0 },
      { day: '2026-12-11', experiment: 'popular-ranker', variant: 'r5', impressions: 2, clicks: 1 },
    ]);
    // The day's hash expires by itself, after the last copy has been taken.
    expect(await redis.ttl('exp:counts:2026-12-11')).toBeGreaterThan(2 * 86_400);
  });

  it('copies families sent to a place to PostgreSQL without double counting (N7)', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    await upsertBook(database.db, {
      source: 'test',
      sourceRef: 'gruffalo',
      title: 'The Gruffalo',
      authors: [],
      subjects: [],
      kind: 'picture-book',
      age: { from: 6, to: 8, source: 'rule' },
      language: 'en',
      editions: [{ sourceRef: 'gruffalo', isbn13: '9781509804757', language: 'en' }],
    });
    const editionId = (await editionIdByIsbn(database.db, '9781509804757')) ?? '';
    const { rows } = await database.pool.query<{ id: string }>(
      "insert into providers (slug, name, kind, source, source_ref) values ('kite', 'Kite', 'bookstore', 'test', 'kite') returning id",
    );
    const providerId = rows[0]?.id ?? '';
    await countOutbound(redis, { providerId, editionId, action: 'directions' }, now);
    await countOutbound(redis, { providerId, editionId, action: 'directions' }, now);

    expect(await flushOutbound(redis, database, now)).toEqual({ rows: 1 });
    await flushOutbound(redis, database, now); // a second copy changes nothing
    expect(await outboundReport(database.db, providerId, 30, now)).toMatchObject({
      directions: 2,
      website: 0,
      books: [{ title: 'The Gruffalo', clicks: 2 }],
    });
  });
});
