import {
  addDailyCounts,
  addPairCounts,
  pairKey,
  type BookCounts,
  type Database,
} from '@booknearbuy/server';
import { ACTIVITY_STREAM, activityEventSchema, VISIT_MINUTES } from '@booknearbuy/shared';
import type { Redis } from 'ioredis';

export const CONSUMER_GROUP = 'aggregator';
const CONSUMER = 'aggregator-1';
const BATCH = 500;
/** Books remembered per visit when looking for pairs. */
const VISIT_MEMORY = 10;

export interface AggregateSummary {
  events: number;
  ignored: number;
  books: number;
  pairs: number;
}

type StreamReply = [string, [string, string[]][]][] | null;

/** Stream entries are id plus a flat list of field, value, field, value. */
function fieldsOf(values: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < values.length; i += 2) out[values[i] ?? ''] = values[i + 1] ?? '';
  return out;
}

/** UTC day of a stream id: "1765090800000-0" is milliseconds, then a counter. */
const dayOf = (streamId: string) =>
  new Date(Number(streamId.split('-')[0])).toISOString().slice(0, 10);

/**
 * Turns raw activity into anonymous counts, then deletes the raw events.
 * Uses a Redis consumer group: an event is acknowledged only after its counts are saved, so a
 * crash in between means the event is counted on the next run (at-least-once), never lost.
 */
export class ActivityAggregator {
  constructor(
    private readonly redis: Redis,
    private readonly database: Database,
  ) {}

  async ensureGroup(): Promise<void> {
    try {
      // "0": a new group starts with events already waiting; MKSTREAM creates an empty stream.
      await this.redis.xgroup('CREATE', ACTIVITY_STREAM, CONSUMER_GROUP, '0', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
  }

  /** Processes up to `maxBatches` batches; returns what was counted. */
  async run(maxBatches = 10): Promise<AggregateSummary> {
    await this.ensureGroup();
    const total: AggregateSummary = { events: 0, ignored: 0, books: 0, pairs: 0 };
    // First anything this consumer read before but never acknowledged (e.g. after a crash).
    for (const startId of ['0', '>']) {
      for (let i = 0; i < maxBatches; i++) {
        const reply = (await this.redis.xreadgroup(
          'GROUP',
          CONSUMER_GROUP,
          CONSUMER,
          'COUNT',
          BATCH,
          'STREAMS',
          ACTIVITY_STREAM,
          startId,
        )) as StreamReply;
        const entries = reply?.[0]?.[1] ?? [];
        if (entries.length === 0) break;
        const batch = await this.processBatch(entries);
        total.events += batch.events;
        total.ignored += batch.ignored;
        total.books += batch.books;
        total.pairs += batch.pairs;
        if (entries.length < BATCH) break;
      }
    }
    return total;
  }

  private async processBatch(entries: [string, string[]][]): Promise<AggregateSummary> {
    const countsByDay = new Map<string, Map<string, BookCounts>>();
    const pairs = new Map<string, number>();
    let ignored = 0;

    for (const [id, values] of entries) {
      const parsed = activityEventSchema.safeParse(fieldsOf(values));
      if (!parsed.success) {
        ignored++;
        continue;
      }
      const { type, workId, visit } = parsed.data;
      const day = dayOf(id);
      const counts = countsByDay.get(day) ?? new Map<string, BookCounts>();
      countsByDay.set(day, counts);
      const book = counts.get(workId) ?? { views: 0, searchClicks: 0 };
      if (type === 'book-view') book.views++;
      else book.searchClicks++;
      counts.set(workId, book);

      if (type === 'book-view') {
        for (const earlier of await this.rememberView(visit, workId)) {
          const key = pairKey(earlier, workId).join('|');
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
        }
      }
    }

    let books = 0;
    for (const [day, counts] of countsByDay)
      books += await addDailyCounts(this.database.db, day, counts);
    const pairRows = await addPairCounts(this.database.db, pairs);

    // Saved: now the raw events can go. XDEL removes them from the stream for good.
    const ids = entries.map(([id]) => id);
    await this.redis.xack(ACTIVITY_STREAM, CONSUMER_GROUP, ...ids);
    await this.redis.xdel(ACTIVITY_STREAM, ...ids);
    return { events: entries.length - ignored, ignored, books, pairs: pairRows };
  }

  /**
   * Remembers the last few books opened in this visit, for 30 minutes, and returns the ones
   * opened before this one. The visit id is random and short-lived; it is never stored in
   * PostgreSQL or connected to anyone.
   */
  private async rememberView(visit: string, workId: string): Promise<string[]> {
    const key = `visit:${visit}`;
    const earlier = await this.redis.lrange(key, 0, VISIT_MEMORY - 1);
    await this.redis
      .multi()
      .lrem(key, 0, workId)
      .lpush(key, workId)
      .ltrim(key, 0, VISIT_MEMORY - 1)
      .expire(key, VISIT_MINUTES * 60)
      .exec();
    return [...new Set(earlier)].filter((id) => id !== workId);
  }
}
