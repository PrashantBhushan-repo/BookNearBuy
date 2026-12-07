import { z } from 'zod';
import { ageSourceSchema, bookSummarySchema, READER_AGE_MAX, READER_AGE_MIN } from './catalog.js';

/**
 * The book review tool: editors check the books our rules let in, fix reading ages and hide
 * books that are not right for children. Every change is kept in an audit trail.
 */

/** Which books to list: still to check, already checked, or hidden. */
export const REVIEW_VIEWS = ['queue', 'reviewed', 'hidden'] as const;
export const reviewViewSchema = z.enum(REVIEW_VIEWS);
export type ReviewView = z.infer<typeof reviewViewSchema>;

export const reviewListQuerySchema = z.object({
  view: reviewViewSchema.default('queue'),
  /** Part of a title or author, to find one book. */
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

/** Why a book is near the top of the queue: worth a second look. */
export const REVIEW_FLAGS = ['mature-tag', 'age-by-rule', 'wide-age-range', 'teen-only'] as const;
export const reviewFlagSchema = z.enum(REVIEW_FLAGS);
export type ReviewFlag = z.infer<typeof reviewFlagSchema>;

export const reviewItemSchema = bookSummarySchema.extend({
  subjects: z.array(z.string()),
  ageSource: ageSourceSchema,
  sourcePopularity: z.number().int(),
  /** Opens of the book page in the last 30 days (anonymous counts). */
  recentViews: z.number().int(),
  flags: z.array(reviewFlagSchema),
  reviewedAt: z.iso.datetime().nullable(),
  hiddenAt: z.iso.datetime().nullable(),
  hiddenReason: z.string().nullable(),
});
export type ReviewItem = z.infer<typeof reviewItemSchema>;

export const reviewListResponseSchema = z.object({
  view: reviewViewSchema,
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  items: z.array(reviewItemSchema),
});
export type ReviewListResponse = z.infer<typeof reviewListResponseSchema>;

const reasonSchema = z.string().trim().min(3).max(300);
const age = z.number().int().min(READER_AGE_MIN).max(READER_AGE_MAX);

/** One editor decision about one book. */
export const reviewActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z
    .object({
      action: z.literal('set-age'),
      ageFrom: age,
      ageTo: age,
      reason: reasonSchema.optional(),
    })
    .refine((v) => v.ageFrom <= v.ageTo, {
      message: 'The lowest age must not be above the highest.',
      path: ['ageTo'],
    }),
  // Hiding a book needs a reason: the next editor must know why it is gone.
  z.object({ action: z.literal('hide'), reason: reasonSchema }),
  z.object({ action: z.literal('unhide'), reason: reasonSchema.optional() }),
]);
export type ReviewAction = z.infer<typeof reviewActionSchema>;

export const reviewEntrySchema = z.object({
  id: z.uuid(),
  action: z.enum(['approve', 'set-age', 'hide', 'unhide']),
  ageFrom: z.number().int().nullable(),
  ageTo: z.number().int().nullable(),
  reason: z.string().nullable(),
  /** "editor" or "admin token": never an email, so the trail can be shown to any editor. */
  reviewer: z.string(),
  createdAt: z.iso.datetime(),
});
export type ReviewEntry = z.infer<typeof reviewEntrySchema>;

export const reviewResultSchema = z.object({
  item: reviewItemSchema,
  history: z.array(reviewEntrySchema),
});
export type ReviewResult = z.infer<typeof reviewResultSchema>;

/** Make an account an editor, or take it back. Admin token only. */
export const setEditorRequestSchema = z.object({
  email: z.email().trim().toLowerCase(),
  isAdmin: z.boolean(),
});
