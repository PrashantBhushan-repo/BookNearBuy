import {
  editionIdsByIsbn,
  finishWebhookDelivery,
  getWebhookDelivery,
  markWebhookDeliveryRunning,
  upsertOffers,
  type Database,
  type ResolvedOffer,
  type WebhookDeliveryResult,
} from '@booknearbuy/server';
import {
  CATALOG_QUEUE,
  toIsbn13,
  webhookPayloadSchema,
  type WebhookPayload,
  type ProcessWebhookJob,
  type WebhookProblem,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DATABASE } from '../catalog/catalog.tokens.js';
import { IsbnLookups } from './isbn-lookups.js';

const emptyResult = (): WebhookDeliveryResult => ({
  added: 0,
  updated: 0,
  older: 0,
  waiting: 0,
  failed: 0,
  problems: [],
});

type CheckedOffer = WebhookPayload['offers'][number];

interface Entry {
  index: number;
  isbn13: string;
  offer: CheckedOffer;
}

/**
 * Saves the offers in one partner message (N4) through the single write path, with source
 * `webhook`, dated when the partner says the data was true. Messages can arrive out of order;
 * `onlyIfNewer` makes an older one leave newer offers alone.
 */
@Injectable()
export class WebhookImporter {
  private readonly logger = new Logger(WebhookImporter.name);
  private readonly lookups: IsbnLookups;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @InjectQueue(CATALOG_QUEUE) catalogQueue: Queue,
  ) {
    this.lookups = new IsbnLookups(database, catalogQueue);
  }

  async process(job: ProcessWebhookJob): Promise<WebhookDeliveryResult> {
    const db = this.database.db;
    const delivery = await getWebhookDelivery(db, job.deliveryId);
    if (!delivery) throw new Error(`No webhook delivery ${job.deliveryId}`);
    if (delivery.status === 'done' || delivery.status === 'failed') return emptyResult();
    await markWebhookDeliveryRunning(db, delivery.id);

    // Checked by the API already; checked again because it comes back from storage.
    const payload = webhookPayloadSchema.parse(delivery.payload);
    const result = emptyResult();
    const entries = this.entries(payload.offers, result);

    const editions = await editionIdsByIsbn(db, [...new Set(entries.map((e) => e.isbn13))]);
    const known: ResolvedOffer[] = [];
    const unknown: Entry[] = [];
    for (const entry of entries) {
      const editionId = editions.get(entry.isbn13);
      if (!editionId) {
        unknown.push(entry);
        continue;
      }
      const { offer } = entry;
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

    const saved = await upsertOffers(
      db,
      delivery.providerId,
      known,
      'webhook',
      new Date(delivery.occurredAt),
      { onlyIfNewer: true },
    );
    result.added = saved.filter((s) => s.created).length;
    result.updated = saved.length - result.added;
    result.older = known.length - saved.length;

    const lookups = await this.lookups.lookUp(
      [...new Set(unknown.map((e) => e.isbn13))],
      'Partner webhook',
    );
    for (const entry of unknown) {
      const canWait = lookups.get(entry.isbn13) ?? false;
      if (canWait) result.waiting += 1;
      else result.failed += 1;
      result.problems.push({
        index: entry.index,
        isbn: entry.isbn13,
        message: canWait
          ? 'New to BookNearBuy: looking it up now. Send this offer again in a few minutes.'
          : 'Not in Open Library, or not a book for children aged 6 to 14.',
      });
    }

    result.problems.sort((a, b) => a.index - b.index);
    await finishWebhookDelivery(db, delivery.id, result);
    this.logger.log(
      `webhook ${delivery.id}: ${result.added} added, ${result.updated} updated, ` +
        `${result.older} older, ${result.waiting} waiting, ${result.failed} failed`,
    );
    return result;
  }

  /** After the last retry of a message that kept failing: the portal shows it as failed. */
  async markFailed(deliveryId: string): Promise<void> {
    await finishWebhookDelivery(this.database.db, deliveryId, emptyResult(), 'failed');
  }

  /** Normalises ISBNs; the same ISBN and type twice keeps the later entry, and says so. */
  private entries(offers: CheckedOffer[], result: WebhookDeliveryResult): Entry[] {
    const byKey = new Map<string, Entry>();
    offers.forEach((offer, index) => {
      const isbn13 = toIsbn13(offer.isbn);
      if (!isbn13) {
        result.failed += 1;
        result.problems.push(this.problem(index, offer.isbn, 'Not a valid ISBN.'));
        return;
      }
      const key = `${isbn13}:${offer.type}`;
      const earlier = byKey.get(key);
      if (earlier) {
        result.problems.push(
          this.problem(
            index,
            isbn13,
            `Same ISBN and type as entry ${earlier.index}; this one used.`,
          ),
        );
      }
      byKey.set(key, { index, isbn13, offer });
    });
    return [...byKey.values()];
  }

  private problem(index: number, isbn: string | null, message: string): WebhookProblem {
    return { index, isbn, message };
  }
}
