import { z } from 'zod';
import { offerInputSchema } from './offers.js';
import { PROVIDER_KINDS } from './providers.js';

/**
 * Scheduled syncs (N5): the worker pulls a partner's feed on a timer, for libraries' catalogue
 * APIs, online sellers and rental services. Only editors add feeds (the worker fetches the URL).
 */
export const SYNC_QUEUE = 'sync';
/** Runs every minute: queues the feeds that are due. */
export const SYNC_DUE_JOB = 'sync-due';
export const RUN_SYNC_JOB = 'run-sync';
export const runSyncJobSchema = z.object({ syncId: z.uuid() });
export type RunSyncJob = z.infer<typeof runSyncJobSchema>;

export const SYNC_FORMATS = ['offers-feed', 'library-holdings'] as const;
export type SyncFormat = (typeof SYNC_FORMATS)[number];
export const SYNC_STATUSES = ['ok', 'not-modified', 'failed'] as const;

/** Online kinds an editor may create with a feed; places you walk into come from the directory. */
export const ONLINE_KINDS = ['online-new', 'online-used', 'rental'] as const;

export const SYNC_MIN_MINUTES = 15;
export const SYNC_MAX_PAGES = 50;
export const SYNC_MAX_BYTES = 10 * 1024 * 1024;

/** `offers-feed`: our own offer shape, in pages. `next` must stay on the same site. */
export const offersFeedPageSchema = z.object({
  offers: z.array(z.unknown()).max(5_000),
  next: z.url().nullable().default(null),
});

/** `library-holdings`: what a library catalogue typically knows: copies and loan length. */
export const libraryHoldingSchema = z.object({
  isbn: z.string().min(10).max(20),
  copies: z.number().int().min(0).max(10_000),
  available: z.number().int().min(0).max(10_000),
  loanDays: z.number().int().min(1).max(120).nullable().default(null),
});
export const libraryHoldingsPageSchema = z.object({
  holdings: z.array(z.unknown()).max(5_000),
  nextPage: z.url().nullable().default(null),
});

/** One offer from any feed, after its format's adapter: the portal form's own schema. */
export const syncedOfferSchema = offerInputSchema;

const httpUrl = z
  .url()
  .max(500)
  .refine((u) => /^https?:\/\//i.test(u), 'must start with http:// or https://');

export const syncCreateSchema = z
  .object({
    /** An existing place, by the slug in its /places address (e.g. a library). */
    placeSlug: z.string().trim().min(1).max(120).optional(),
    /** Or a new online seller or rental service. */
    newPlace: z
      .object({
        name: z.string().trim().min(2).max(200),
        kind: z.enum(ONLINE_KINDS),
        website: httpUrl,
      })
      .optional(),
    format: z.enum(SYNC_FORMATS),
    url: httpUrl,
    intervalMinutes: z.coerce.number().int().min(SYNC_MIN_MINUTES).max(1_440).default(360),
  })
  .refine((v) => Boolean(v.placeSlug) !== Boolean(v.newPlace), {
    message: 'Give either an existing place or a new online one, not both',
    path: ['placeSlug'],
  });
export type SyncCreate = z.infer<typeof syncCreateSchema>;

export const syncPatchSchema = z.object({ enabled: z.boolean() });

export const syncCountsSchema = z.object({
  seen: z.number().int(),
  added: z.number().int(),
  updated: z.number().int(),
  markedOut: z.number().int(),
  waiting: z.number().int(),
  failed: z.number().int(),
});
export type SyncCounts = z.infer<typeof syncCountsSchema>;

export const syncSchema = z.object({
  id: z.uuid(),
  providerId: z.uuid(),
  providerName: z.string(),
  providerSlug: z.string(),
  providerKind: z.enum(PROVIDER_KINDS),
  format: z.enum(SYNC_FORMATS),
  url: z.string(),
  intervalMinutes: z.number().int(),
  enabled: z.boolean(),
  lastStatus: z.enum(SYNC_STATUSES).nullable(),
  lastError: z.string().nullable(),
  lastStartedAt: z.iso.datetime().nullable(),
  lastFinishedAt: z.iso.datetime().nullable(),
  nextRunAt: z.iso.datetime(),
  counts: syncCountsSchema,
});
export type Sync = z.infer<typeof syncSchema>;

export const syncListSchema = z.object({ syncs: z.array(syncSchema) });
