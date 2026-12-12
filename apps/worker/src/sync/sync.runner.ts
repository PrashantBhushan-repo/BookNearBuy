import {
  confirmSyncedOffers,
  editionIdsByIsbn,
  finishSync,
  getSync,
  markSyncStarted,
  markUnlistedOutOfStock,
  upsertOffers,
  type Database,
  type ResolvedOffer,
} from '@booknearbuy/server';
import { SYNC_MAX_BYTES, SYNC_MAX_PAGES, toIsbn13, type SyncCounts } from '@booknearbuy/shared';
import { Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { IsbnLookups } from '../offers/isbn-lookups.js';
import { FeedError, fetchFeedPage, type FeedFetchOptions } from './feed-client.js';
import { readFeedPage, type SyncedOffer } from './feed-formats.js';

const BATCH = 500;

export interface SyncRunnerOptions {
  userAgent: string;
  allowPrivate: boolean;
  timeoutMs?: number;
  resolve?: FeedFetchOptions['resolve'];
}

export type SyncOutcome = 'skipped' | 'ok' | 'not-modified' | 'failed';

/**
 * One run of one feed (N5). Reads every page, saves offers through the single write path with
 * source `sync`, and, after a complete and clean read, marks the synced offers the feed no
 * longer lists as out of stock. Offers the place typed in itself are never touched.
 */
export class SyncRunner {
  private readonly logger = new Logger(SyncRunner.name);
  private readonly lookups: IsbnLookups;

  constructor(
    private readonly database: Database,
    catalogQueue: Queue,
    private readonly options: SyncRunnerOptions,
  ) {
    this.lookups = new IsbnLookups(database, catalogQueue);
  }

  /** Throws a retryable FeedError for network trouble, so BullMQ tries again with backoff. */
  async run(syncId: string): Promise<SyncOutcome> {
    const db = this.database.db;
    const sync = await getSync(db, syncId);
    if (!sync || !sync.enabled) return 'skipped';
    const started = new Date();
    await markSyncStarted(db, sync.id, started);

    try {
      const read = await this.readAll(sync.url, sync.format, sync.etag);
      if (read === 'not-modified') {
        await confirmSyncedOffers(db, sync.providerId, started);
        await finishSync(db, sync.id, { status: 'not-modified' });
        return 'not-modified';
      }
      const counts = await this.save(sync.providerId, read.offers, read.failed, started);
      // Only a complete, clean read may say "no longer listed": a broken page must not empty
      // the shelf.
      if (counts.failed === 0) {
        counts.markedOut = await markUnlistedOutOfStock(db, sync.providerId, started, new Date(), {
          as: 'sync',
          only: 'sync',
        });
      }
      await finishSync(db, sync.id, {
        status: 'ok',
        etag: read.etag,
        counts,
        error: counts.failed ? `${counts.failed} items could not be used` : null,
      });
      this.logger.log(`sync ${sync.id} ${sync.providerName}: ${JSON.stringify(counts)}`);
      return 'ok';
    } catch (error) {
      if (error instanceof FeedError && !error.retryable) {
        await finishSync(db, sync.id, { status: 'failed', error: error.message });
        return 'failed';
      }
      throw error;
    }
  }

  /** After the last retry of a run that kept failing. */
  async markFailed(syncId: string, message: string): Promise<void> {
    await finishSync(this.database.db, syncId, { status: 'failed', error: message });
  }

  private async readAll(
    firstUrl: string,
    format: Parameters<typeof readFeedPage>[0],
    etag: string | null,
  ): Promise<'not-modified' | { offers: SyncedOffer[]; failed: number; etag: string | null }> {
    const origin = new URL(firstUrl).origin;
    const offers: SyncedOffer[] = [];
    let failed = 0;
    let firstEtag: string | null = null;
    let url: string | null = firstUrl;
    for (let page = 0; url; page += 1) {
      if (page >= SYNC_MAX_PAGES) throw new FeedError(`More than ${SYNC_MAX_PAGES} pages`, false);
      if (new URL(url).origin !== origin) {
        throw new FeedError('The next page is on another site; pages must stay on one site', false);
      }
      const answer = await fetchFeedPage(url, {
        // The ETag describes the first page; later pages are always read in full.
        etag: page === 0 ? etag : null,
        userAgent: this.options.userAgent,
        timeoutMs: this.options.timeoutMs ?? 30_000,
        maxBytes: SYNC_MAX_BYTES,
        allowPrivate: this.options.allowPrivate,
        resolve: this.options.resolve,
      });
      if (answer.status === 'not-modified') {
        if (page === 0) return 'not-modified';
        throw new FeedError('A later page answered "not modified"', false);
      }
      if (page === 0) firstEtag = answer.etag;
      const read = readFeedPage(format, answer.body);
      for (const item of read.items) {
        if ('offer' in item) offers.push(item.offer);
        else failed += 1;
      }
      url = read.next;
    }
    return { offers, failed, etag: firstEtag };
  }

  private async save(
    providerId: string,
    offers: SyncedOffer[],
    failedItems: number,
    at: Date,
  ): Promise<SyncCounts> {
    const db = this.database.db;
    const counts: SyncCounts = {
      seen: offers.length + failedItems,
      added: 0,
      updated: 0,
      markedOut: 0,
      waiting: 0,
      failed: failedItems,
    };
    // One offer per ISBN and type; a later item wins.
    const byKey = new Map<string, { isbn13: string; offer: SyncedOffer }>();
    for (const offer of offers) {
      const isbn13 = toIsbn13(offer.isbn);
      if (!isbn13) {
        counts.failed += 1;
        continue;
      }
      byKey.set(`${isbn13}:${offer.type}`, { isbn13, offer });
    }
    const entries = [...byKey.values()];
    const editions = await editionIdsByIsbn(db, [...new Set(entries.map((e) => e.isbn13))]);
    const known: ResolvedOffer[] = [];
    const unknown = new Set<string>();
    for (const { isbn13, offer } of entries) {
      const editionId = editions.get(isbn13);
      if (!editionId) {
        unknown.add(isbn13);
        continue;
      }
      known.push({
        editionId,
        type: offer.type,
        pricePaise: offer.pricePaise,
        depositPaise: offer.depositPaise,
        rentalDays: offer.rentalDays,
        condition: offer.condition,
        copies: offer.copies,
        inStock: offer.inStock,
        note: offer.note,
        url: offer.url,
      });
    }
    for (let i = 0; i < known.length; i += BATCH) {
      const saved = await upsertOffers(db, providerId, known.slice(i, i + BATCH), 'sync', at);
      for (const s of saved) {
        if (s.created) counts.added += 1;
        else if (s.changed) counts.updated += 1;
      }
    }
    // Books new to us are looked up; the next run saves them. Not failures: they do not block
    // marking missing offers out of stock.
    const lookups = await this.lookups.lookUp([...unknown], 'Partner sync');
    for (const isbn13 of unknown) {
      if (lookups.get(isbn13)) counts.waiting += 1;
    }
    return counts;
  }
}
