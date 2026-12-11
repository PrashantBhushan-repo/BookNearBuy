import { summariesByIds, type Database } from '@booknearbuy/server';
import type { BookSummary, Shelf, ShelfExperiment } from '@booknearbuy/shared';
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
}

export interface Feed {
  shelves: Shelf[];
  builtAt: string | null;
  /** Milliseconds spent waiting for each store, for the Server-Timing header. */
  timing: { redis: number; db: number };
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

  async assemble(plans: ShelfPlan[]): Promise<Feed> {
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
    const used = new Set<string>();
    const shelves: Shelf[] = [];
    plans.forEach((plan, i) => {
      const books = direct[i] ?? (lists.get(plan.key) ?? []).flatMap((id) => byId.get(id) ?? []);
      const fresh = books
        .filter((book) => !used.has(book.id) && (plan.keep?.(book) ?? true))
        .slice(0, SHELF);
      if (fresh.length < MIN_BOOKS) return;
      fresh.forEach((book) => used.add(book.id));
      // A shelf filled from the catalogue fallback is not the variant, so it is not counted.
      const experiment = plan.experiment && !direct[i] ? { experiment: plan.experiment } : {};
      shelves.push({
        key: plan.key,
        title: plan.title,
        why: plan.why,
        books: fresh,
        ...experiment,
      });
    });
    this.metrics.feedStore.observe({ store: 'redis' }, redisMs / 1000);
    this.metrics.feedStore.observe({ store: 'db' }, dbMs / 1000);
    if (builtAt === null && plans.some((plan) => plan.list)) this.metrics.feedWithoutLists.inc();
    return { shelves, builtAt, timing: { redis: redisMs, db: dbMs } };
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
  return `redis;dur=${timing.redis.toFixed(1)}, db;dur=${timing.db.toFixed(1)}`;
}
