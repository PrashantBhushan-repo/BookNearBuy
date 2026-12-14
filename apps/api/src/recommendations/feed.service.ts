import { nearbyStock, summariesByIds, type Database } from '@booknearbuy/server';
import {
  boostAvailable,
  NEARBY_RADIUS_KM,
  nearbyNote,
  type BookSummary,
  type NearbyStock,
  type Shelf,
  type ShelfExperiment,
} from '@booknearbuy/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';
import { MetricsService } from '../metrics/metrics.service.js';

/** A shelf before it has books: where its books come from, and how to show it. */
export interface ShelfPlan {
  key: string;
  title: string;
  why: string;
  /** A precomputed list in Redis (without the build prefix), and how many ids to read. */
  list?: { key: string; size: number };
  /** Books straight from PostgreSQL: for shelves the ML service does not precompute. */
  load?: () => Promise<BookSummary[]>;
  /** Used when the list is missing (lists not built yet, or Redis away). */
  fallback?: () => Promise<BookSummary[]>;
  /** Keeps only some books, e.g. those in the child's languages. */
  keep?: (book: BookSummary) => boolean;
  /** The experiment and variant this shelf shows (R7); dropped if the list was not there. */
  experiment?: ShelfExperiment;
  /** R8: lift books available near the family up this shelf (boost, never filter). */
  boostNearby?: boolean;
  /** Fewer books than this and the shelf is left out (default 3). */
  minBooks?: number;
  /**
   * R8: the nearby shelves answer "where can I get it?", not "what to read", so they may repeat
   * a book from another shelf, and do not take books away from the shelves after them.
   */
  independent?: boolean;
}

/** R8: the family's point for this page only, rounded in the browser and never kept. */
export interface NearbyRequest {
  lat: number;
  lng: number;
}

export interface Feed {
  shelves: Shelf[];
  builtAt: string | null;
  /** Milliseconds spent waiting for each store, for the Server-Timing header. */
  /** `nearby` only when the page carried a point (R8). */
  timing: { redis: number; db: number; nearby?: number };
  /** R8: how many books on the page are on a shelf nearby; null without a point. */
  nearbyBooks: number | null;
}

const SHELF = 12;
const MIN_BOOKS = 3;
const REDIS_TIMEOUT_MS = 300;

/**
 * Turns shelf plans into shelves. However many shelves a page has, the precomputed lists are
 * read in one Redis round trip (a pipeline) and their books in one PostgreSQL query. Shelves
 * keep the order of the plans, a book appears on one shelf at most, and a shelf with fewer
 * than three books is left out.
 */
@Injectable()
export class FeedService {
  private readonly logger = new Logger(FeedService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(MetricsService) private readonly metrics: MetricsService,
  ) {}

  async assemble(plans: ShelfPlan[], near?: NearbyRequest): Promise<Feed> {
    let started = performance.now();
    const { lists, builtAt } = await this.readLists(plans);
    const redisMs = performance.now() - started;

    started = performance.now();
    const ids = [...new Set([...lists.values()].flat())];
    const [found, direct] = await Promise.all([
      summariesByIds(this.database.db, ids),
      Promise.all(plans.map((plan) => this.directBooks(plan, lists.get(plan.key)))),
    ]);
    const dbMs = performance.now() - started;

    const byId = new Map(found.map((book) => [book.id, book]));
    const candidates = plans.map(
      (plan, i) => direct[i] ?? (lists.get(plan.key) ?? []).flatMap((id) => byId.get(id) ?? []),
    );
    started = performance.now();
    const stock = near
      ? await this.stockNear(near, candidates.flat())
      : new Map<string, NearbyStock>();
    const nearbyMs = performance.now() - started;

    const used = new Set<string>();
    const shelves: Shelf[] = [];
    plans.forEach((plan, i) => {
      const ordered = plan.boostNearby
        ? boostAvailable(candidates[i] ?? [], (book) => stock.has(book.id))
        : (candidates[i] ?? []);
      const fresh = ordered
        .filter((book) => (plan.independent || !used.has(book.id)) && (plan.keep?.(book) ?? true))
        .slice(0, SHELF);
      if (fresh.length < (plan.minBooks ?? MIN_BOOKS)) return;
      if (!plan.independent) fresh.forEach((book) => used.add(book.id));
      const notes = Object.fromEntries(
        fresh.flatMap((book) => {
          const here = stock.get(book.id);
          return here ? [[book.id, nearbyNote(here)]] : [];
        }),
      );
      // A shelf filled from the catalogue fallback is not the variant, so it is not counted.
      const experiment = plan.experiment && !direct[i] ? { experiment: plan.experiment } : {};
      shelves.push({
        key: plan.key,
        title: plan.title,
        why: plan.why,
        books: fresh,
        ...experiment,
        ...(Object.keys(notes).length > 0 ? { notes } : {}),
      });
    });
    this.metrics.feedStore.observe({ store: 'redis' }, redisMs / 1000);
    this.metrics.feedStore.observe({ store: 'db' }, dbMs / 1000);
    if (builtAt === null && plans.some((plan) => plan.list)) this.metrics.feedWithoutLists.inc();
    // Distinct books: a nearby shelf may repeat a book from another shelf.
    const nearbyBooks = near
      ? new Set(shelves.flatMap((shelf) => Object.keys(shelf.notes ?? {}))).size
      : null;
    return {
      shelves,
      builtAt,
      timing: { redis: redisMs, db: dbMs, ...(near ? { nearby: nearbyMs } : {}) },
      nearbyBooks,
    };
  }

  /**
   * Which candidate books are on a shelf near the family. A failure here only costs the notes and
   * the lift: the page is still drawn from the lists.
   */
  private async stockNear(
    near: NearbyRequest,
    books: BookSummary[],
  ): Promise<Map<string, NearbyStock>> {
    try {
      return await nearbyStock(
        this.database.db,
        near,
        books.map((book) => book.id),
        { radiusKm: NEARBY_RADIUS_KM, now: new Date() },
      );
    } catch (error) {
      this.logger.warn(`Nearby stock unavailable: ${(error as Error).message}`);
      return new Map();
    }
  }

  /** Books that do not come from a Redis list: loaded directly, or the fallback. */
  private async directBooks(plan: ShelfPlan, ids?: string[]): Promise<BookSummary[] | null> {
    if (plan.load) return plan.load();
    if (plan.fallback && (!ids || ids.length === 0)) return plan.fallback();
    return null;
  }

  /** Every plan's list in one pipeline. Empty when the lists are not built or Redis is away. */
  private async readLists(
    plans: ShelfPlan[],
  ): Promise<{ lists: Map<string, string[]>; builtAt: string | null }> {
    const wanted = plans.filter((plan) => plan.list);
    try {
      const build = await withTimeout(this.redis.get('rec:current'));
      if (!build || wanted.length === 0) return { lists: new Map(), builtAt: null };
      const pipeline = this.redis.pipeline();
      for (const plan of wanted) {
        const list = plan.list;
        if (list) pipeline.lrange(`rec:${build}:${list.key}`, 0, list.size - 1);
      }
      pipeline.hget(`rec:${build}:meta`, 'built_at');
      const replies = (await withTimeout(pipeline.exec())) ?? [];
      const lists = new Map<string, string[]>();
      wanted.forEach((plan, i) => {
        const [error, value] = replies[i] ?? [null, []];
        if (!error && Array.isArray(value)) lists.set(plan.key, value as string[]);
      });
      const meta = replies[wanted.length];
      const builtAt = meta && !meta[0] && typeof meta[1] === 'string' ? meta[1] : null;
      return { lists, builtAt };
    } catch (error) {
      this.logger.warn(`Recommendation lists unavailable: ${(error as Error).message}`);
      return { lists: new Map(), builtAt: null };
    }
  }
}

export function withTimeout<T>(promise: Promise<T>, ms = REDIS_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** The Server-Timing header: browsers' developer tools show it beside each request. */
export function serverTiming(timing: Feed['timing']): string {
  const parts = [`redis;dur=${timing.redis.toFixed(1)}`, `db;dur=${timing.db.toFixed(1)}`];
  if (timing.nearby !== undefined) parts.push(`nearby;dur=${timing.nearby.toFixed(1)}`);
  return parts.join(', ');
}
