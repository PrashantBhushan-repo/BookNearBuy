import {
  libraryHoldingSchema,
  libraryHoldingsPageSchema,
  offersFeedPageSchema,
  syncedOfferSchema,
  type SyncFormat,
} from '@booknearbuy/shared';
import type { z } from 'zod';
import { FeedError } from './feed-client.js';

export type SyncedOffer = z.output<typeof syncedOfferSchema>;

export interface ReadPage {
  /** Each item as an offer, or why it could not be used. */
  items: ({ offer: SyncedOffer } | { error: string; isbn: string | null })[];
  next: string | null;
}

const firstIssue = (error: z.ZodError) => {
  const issue = error.issues[0];
  return issue ? `${issue.path.join('.') || 'item'}: ${issue.message}` : 'not a valid item';
};

const isbnOf = (item: unknown): string | null =>
  typeof item === 'object' && item && 'isbn' in item && typeof item.isbn === 'string'
    ? item.isbn
    : null;

/** Our own offer shape: nothing to translate, only to check. */
function readOffersFeed(body: unknown): ReadPage {
  const page = offersFeedPageSchema.safeParse(body);
  if (!page.success) throw new FeedError(`Not an offers feed: ${firstIssue(page.error)}`, false);
  return {
    next: page.data.next,
    items: page.data.offers.map((item) => {
      const offer = syncedOfferSchema.safeParse(item);
      return offer.success
        ? { offer: offer.data }
        : { error: firstIssue(offer.error), isbn: isbnOf(item) };
    }),
  };
}

/**
 * A library catalogue knows copies and loan length, not prices. Each holding becomes a free
 * "borrow" offer: in stock while a copy is on the shelf.
 */
function readLibraryHoldings(body: unknown): ReadPage {
  const page = libraryHoldingsPageSchema.safeParse(body);
  if (!page.success) {
    throw new FeedError(`Not a library holdings list: ${firstIssue(page.error)}`, false);
  }
  return {
    next: page.data.nextPage,
    items: page.data.holdings.map((item) => {
      const holding = libraryHoldingSchema.safeParse(item);
      if (!holding.success) return { error: firstIssue(holding.error), isbn: isbnOf(item) };
      const h = holding.data;
      const offer = syncedOfferSchema.safeParse({
        isbn: h.isbn,
        type: 'borrow',
        pricePaise: 0,
        copies: Math.min(h.available, 999),
        inStock: h.available > 0,
        note: h.loanDays ? `Loan for ${h.loanDays} days` : null,
      });
      return offer.success
        ? { offer: offer.data }
        : { error: firstIssue(offer.error), isbn: h.isbn };
    }),
  };
}

export function readFeedPage(format: SyncFormat, body: unknown): ReadPage {
  return format === 'library-holdings' ? readLibraryHoldings(body) : readOffersFeed(body);
}
