import { z } from 'zod';
import { PHYSICAL_KINDS, PROVIDER_KINDS, pincodeSchema } from './providers.js';

/**
 * Offers (stage N2): one way to get one edition at one place. Every offer records where it
 * came from and when it was last confirmed, so the site never claims stock that may be stale.
 * Prices are whole paise (₹1 = 100 paise) to keep money out of floating point.
 */
export const OFFER_TYPES = ['borrow', 'new', 'used', 'rent'] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

export const OFFER_CONDITIONS = ['like-new', 'good', 'fair'] as const;
export type OfferCondition = (typeof OFFER_CONDITIONS)[number];

/** Where an offer came from. Only `portal` exists now; the others arrive in N3 to N5. */
export const OFFER_SOURCES = ['portal', 'csv', 'webhook', 'sync'] as const;
export type OfferSource = (typeof OFFER_SOURCES)[number];

/** After this long without a confirmation, an offer is shown as "may have changed". */
export const OFFER_STALE_AFTER_HOURS = 7 * 24;

const paise = z.number().int().min(0).max(10_000_000); // up to ₹1,00,000

/**
 * This book on the place's own website (N7), e.g. a seller's product page. Optional; an empty
 * cell or string means none. "Go to seller" only uses it when it is on the place's own site.
 */
export const offerUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z
    .url({ protocol: /^https?$/ })
    .max(500)
    .nullable(),
);

/** What a shop or library says about one edition. The edition is given by ISBN. */
export const offerInputSchema = z
  .object({
    isbn: z.string().trim().min(10).max(17),
    type: z.enum(OFFER_TYPES),
    pricePaise: paise,
    depositPaise: paise.nullable().default(null),
    /** For rentals: how many days the price covers. */
    rentalDays: z.number().int().min(1).max(365).nullable().default(null),
    /** For used copies. */
    condition: z.enum(OFFER_CONDITIONS).nullable().default(null),
    /** How many copies are on the shelf, when the place counts them. */
    copies: z.number().int().min(0).max(9_999).nullable().default(null),
    inStock: z.boolean().default(true),
    /** A short note shown with the offer, e.g. "Members only" or "Ask at the counter". */
    note: z.string().trim().max(140).nullable().default(null),
    url: offerUrlSchema.default(null),
  })
  .refine((o) => o.type !== 'rent' || o.rentalDays !== null, {
    message: 'A rental needs the number of days the price covers',
    path: ['rentalDays'],
  })
  .refine((o) => o.type !== 'used' || o.condition !== null, {
    message: 'A used copy needs its condition',
    path: ['condition'],
  });
export type OfferInput = z.input<typeof offerInputSchema>;

/** A change to an offer already listed. */
export const offerPatchSchema = z
  .object({
    pricePaise: paise,
    depositPaise: paise.nullable(),
    rentalDays: z.number().int().min(1).max(365).nullable(),
    condition: z.enum(OFFER_CONDITIONS).nullable(),
    copies: z.number().int().min(0).max(9_999).nullable(),
    inStock: z.boolean(),
    note: z.string().trim().max(140).nullable(),
    url: offerUrlSchema,
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, { message: 'Nothing to change' });
export type OfferPatch = z.infer<typeof offerPatchSchema>;

export const offerSchema = z.object({
  id: z.uuid(),
  providerId: z.uuid(),
  editionId: z.uuid(),
  isbn13: z.string().nullable(),
  workSlug: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  coverThumb: z.string().nullable(),
  type: z.enum(OFFER_TYPES),
  pricePaise: z.number().int(),
  depositPaise: z.number().int().nullable(),
  rentalDays: z.number().int().nullable(),
  condition: z.enum(OFFER_CONDITIONS).nullable(),
  copies: z.number().int().nullable(),
  inStock: z.boolean(),
  note: z.string().nullable(),
  url: z.string().nullable(),
  source: z.enum(OFFER_SOURCES),
  sourceUpdatedAt: z.iso.datetime(),
  lastVerifiedAt: z.iso.datetime(),
});
export type Offer = z.infer<typeof offerSchema>;

export const offerListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
});

export const offerListResponseSchema = z.object({
  offers: z.array(offerSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type OfferListResponse = z.infer<typeof offerListResponseSchema>;

/** Saving an offer: either saved, or the book is being fetched and can be added in a minute. */
export const saveOfferResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), created: z.boolean(), offer: offerSchema }),
  z.object({ status: z.literal('looking-up'), isbn13: z.string() }),
]);
export type SaveOfferResponse = z.infer<typeof saveOfferResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Who runs which place, and how they ask to

export const MEMBER_ROLES = ['owner', 'staff'] as const;
export const CLAIM_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/** A place not in our list yet, described by the person who runs it. */
export const newPlaceSchema = z.object({
  name: z.string().trim().min(2).max(200),
  kind: z.enum(PHYSICAL_KINDS),
  address: z.string().trim().min(5).max(400),
  pincode: pincodeSchema,
  phone: z.string().trim().max(40).nullable().default(null),
  website: z
    .url({ protocol: /^https?$/ })
    .max(400)
    .nullable()
    .default(null),
  /** The shop's own position, if they share it; otherwise the PIN code's centre is used. */
  lat: z.number().min(6).max(38).nullable().default(null),
  lng: z.number().min(68).max(98).nullable().default(null),
});
export type NewPlace = z.infer<typeof newPlaceSchema>;

export const claimRequestSchema = z.union([
  z.object({
    providerId: z.uuid(),
    /** Their role there, in their words: "Owner", "Librarian". */
    role: z.string().trim().min(2).max(80),
  }),
  z.object({ place: newPlaceSchema, role: z.string().trim().min(2).max(80) }),
]);
export type ClaimRequest = z.input<typeof claimRequestSchema>;

export const claimSchema = z.object({
  id: z.uuid(),
  status: z.enum(CLAIM_STATUSES),
  role: z.string(),
  /** The place in our list, or null for a new place until it is approved. */
  providerId: z.uuid().nullable(),
  placeName: z.string(),
  placeArea: z.string().nullable(),
  newPlace: newPlaceSchema.nullable(),
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});
export type Claim = z.infer<typeof claimSchema>;

/** A claim as editors see it: with who sent it. */
export const adminClaimSchema = claimSchema.extend({
  accountEmail: z.string(),
  accountName: z.string().nullable(),
});
export type AdminClaim = z.infer<typeof adminClaimSchema>;

export const managedPlaceSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  kind: z.enum(PROVIDER_KINDS),
  area: z.string().nullable(),
  city: z.string().nullable(),
  role: z.enum(MEMBER_ROLES),
  offerCount: z.number().int(),
  /** The oldest confirmation among its offers: what most needs checking. */
  oldestVerifiedAt: z.iso.datetime().nullable(),
});
export type ManagedPlace = z.infer<typeof managedPlaceSchema>;

export const portalResponseSchema = z.object({
  places: z.array(managedPlaceSchema),
  claims: z.array(claimSchema),
});
export type PortalResponse = z.infer<typeof portalResponseSchema>;

export const claimDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve') }),
  z.object({ decision: z.literal('reject'), reason: z.string().trim().min(3).max(300) }),
]);
export type ClaimDecision = z.infer<typeof claimDecisionSchema>;

/** Places matching a name, to pick the one to claim. */
export const placeSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
  pincode: pincodeSchema.optional(),
});

// ---------------------------------------------------------------------------------------------
// Stock files (N3): a shop uploads a spreadsheet instead of typing books one by one

export const STOCK_FILE_TYPES = ['csv', 'xlsx'] as const;
export type StockFileType = (typeof STOCK_FILE_TYPES)[number];
export const STOCK_FILE_CONTENT_TYPES: Record<StockFileType, string> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export const STOCK_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const STOCK_FILE_MAX_ROWS = 5_000;
/** At most this many row problems are kept per import: enough to fix a file. */
export const STOCK_IMPORT_MAX_PROBLEMS = 200;

export const STOCK_IMPORT_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export type StockImportStatus = (typeof STOCK_IMPORT_STATUSES)[number];

export const stockImportProblemSchema = z.object({
  /** The spreadsheet row, counting the header as row 1, as the shop sees it in Excel. */
  row: z.number().int(),
  isbn: z.string().nullable(),
  message: z.string(),
});
export type StockImportProblem = z.infer<typeof stockImportProblemSchema>;

export const stockImportSchema = z.object({
  id: z.uuid(),
  providerId: z.uuid(),
  fileName: z.string(),
  fileType: z.enum(STOCK_FILE_TYPES),
  /** "This file is my full stock list": books not in it are marked out of stock. */
  fullStock: z.boolean(),
  status: z.enum(STOCK_IMPORT_STATUSES),
  rowsTotal: z.number().int(),
  /** Offers created, and offers updated (or confirmed unchanged). */
  added: z.number().int(),
  updated: z.number().int(),
  /** Rows whose ISBN we do not have yet; looked up now, saved when the file is sent again. */
  waiting: z.number().int(),
  failed: z.number().int(),
  /** Offers marked out of stock because a full stock list did not have them. */
  markedOut: z.number().int(),
  /** Why the file could not be read at all, or why a full stock list marked nothing out. */
  note: z.string().nullable(),
  problems: z.array(stockImportProblemSchema),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type StockImport = z.infer<typeof stockImportSchema>;

export const stockImportListSchema = z.object({ imports: z.array(stockImportSchema) });

export const stockUploadQuerySchema = z.object({
  name: z.string().trim().min(1).max(200),
  fullStock: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const IMPORT_STOCK_JOB = 'import-stock';
export const importStockJobSchema = z.object({ importId: z.uuid() });
export type ImportStockJob = z.infer<typeof importStockJobSchema>;
