import { z } from 'zod';
import { bookSummarySchema } from './catalog.js';

/**
 * Anonymous activity. Nothing here identifies a person: no account, no child, no IP address, no
 * cookie. `visit` is a random id the browser keeps in one tab for at most 30 minutes, used only
 * to notice books opened together. DPDP Act section 9(3): no behavioural monitoring of children.
 */
export const ACTIVITY_TYPES = ['book-view', 'search-click'] as const;

export const activityEventSchema = z.object({
  type: z.enum(ACTIVITY_TYPES),
  workId: z.uuid(),
  visit: z.uuid(),
});
export type ActivityEvent = z.infer<typeof activityEventSchema>;

/** Raw events wait here, briefly, until the worker turns them into counts and deletes them. */
export const ACTIVITY_STREAM = 'activity:raw';
export const ACTIVITY_QUEUE = 'activity';
export const AGGREGATE_ACTIVITY_JOB = 'aggregate-activity';
export const PRUNE_ACTIVITY_JOB = 'prune-activity';

/** How long a visit id groups books together, in the browser and in the worker. */
export const VISIT_MINUTES = 30;

export const relatedBooksResponseSchema = z.object({ books: z.array(bookSummarySchema) });

export const trendingQuerySchema = z.object({
  age: z.coerce.number().int().min(6).max(14).optional(),
  days: z.coerce.number().int().min(1).max(30).default(7),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

// ---------------------------------------------------------------------------------------------
// Recommendations (stage R2): precomputed lists in Redis, assembled into shelves.

export const RECOMMENDATIONS_QUEUE = 'recommendations';
export const REBUILD_FEEDS_JOB = 'rebuild-feeds';
/** Embeds new or changed books and rebuilds "more like this" lists (R3). */
export const REFRESH_CONTENT_JOB = 'refresh-content';

export const shelfSchema = z.object({
  key: z.string(),
  title: z.string(),
  why: z.string(),
  books: z.array(bookSummarySchema),
});
export type Shelf = z.infer<typeof shelfSchema>;

export const childShelvesResponseSchema = z.object({
  shelves: z.array(shelfSchema),
  /** When the lists were computed; null when they were not ready and the catalogue was used. */
  builtAt: z.string().nullable(),
});
export type ChildShelvesResponse = z.infer<typeof childShelvesResponseSchema>;

export const popularQuerySchema = z.object({
  age: z.coerce.number().int().min(6).max(14),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
