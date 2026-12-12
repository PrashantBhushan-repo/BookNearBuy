import { z } from 'zod';

/** BookNearBuy is for readers aged 6 to 14. The database enforces the same range. */
export const READER_AGE_MIN = 6;
export const READER_AGE_MAX = 14;

export const BOOK_KINDS = [
  'fiction',
  'picture-book',
  'non-fiction',
  'textbook',
  'poetry',
  'comics',
] as const;
export const bookKindSchema = z.enum(BOOK_KINDS);
export type BookKind = z.infer<typeof bookKindSchema>;

/** Where a reading age came from: the source said so, a rule guessed it, or the school class. */
export const AGE_SOURCES = ['source', 'rule', 'class', 'editor'] as const;
export const ageSourceSchema = z.enum(AGE_SOURCES);
export type AgeSource = z.infer<typeof ageSourceSchema>;

export const COVER_SIZES = { thumb: 160, card: 320, large: 640 } as const;
export type CoverSize = keyof typeof COVER_SIZES;
export const coverSizeSchema = z.enum(['thumb', 'card', 'large']);

// ---------------------------------------------------------------------------------------------
// ISBN

function isbn13CheckDigit(first12: string): number {
  const sum = [...first12].reduce((total, d, i) => total + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

function isValidIsbn10(isbn: string): boolean {
  const sum = [...isbn].reduce((total, c, i) => total + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
  return sum % 11 === 0;
}

/**
 * Turns any written ISBN (10 or 13 digits, with or without hyphens or spaces) into a checked
 * ISBN-13, or null when it is not a valid ISBN. ISBN-13 is the key for every edition.
 */
export function toIsbn13(raw: string): string | null {
  const isbn = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^97[89]\d{10}$/.test(isbn)) {
    return isbn13CheckDigit(isbn.slice(0, 12)) === Number(isbn[12]) ? isbn : null;
  }
  if (/^\d{9}[\dX]$/.test(isbn) && isValidIsbn10(isbn)) {
    const first12 = `978${isbn.slice(0, 9)}`;
    return `${first12}${isbn13CheckDigit(first12)}`;
  }
  return null;
}

export const isbn13Schema = z
  .string()
  .regex(/^97[89]\d{10}$/, 'must be 13 digits starting 978 or 979')
  .refine((value) => toIsbn13(value) === value, 'check digit does not match');

// ---------------------------------------------------------------------------------------------
// Languages: Open Library uses MARC codes ("eng", "hin"); we store BCP 47 tags ("en", "hi").

const MARC_TO_BCP47: Record<string, string> = {
  eng: 'en',
  hin: 'hi',
  mar: 'mr',
  urd: 'ur',
  ben: 'bn',
  tam: 'ta',
  tel: 'te',
  kan: 'kn',
  mal: 'ml',
  guj: 'gu',
  pan: 'pa',
  ori: 'or',
  asm: 'as',
  san: 'sa',
  nep: 'ne',
  snd: 'sd',
  kas: 'ks',
  kok: 'kok',
  mai: 'mai',
  doi: 'doi',
  sat: 'sat',
  mni: 'mni',
  fre: 'fr',
  ger: 'de',
  spa: 'es',
};

/** Language names as NCERT and CSV files write them, mapped to BCP 47 tags. */
const NAME_TO_BCP47: Record<string, string> = {
  english: 'en',
  hindi: 'hi',
  marathi: 'mr',
  urdu: 'ur',
  bengali: 'bn',
  bangla: 'bn',
  tamil: 'ta',
  telugu: 'te',
  kannada: 'kn',
  malayalam: 'ml',
  gujarati: 'gu',
  gujrati: 'gu',
  punjabi: 'pa',
  odia: 'or',
  oriya: 'or',
  assamese: 'as',
  sanskrit: 'sa',
  nepali: 'ne',
  sindhi: 'sd',
  kashmiri: 'ks',
  konkani: 'kok',
  maithili: 'mai',
  maithli: 'mai',
  dogri: 'doi',
  santhali: 'sat',
  manipuri: 'mni',
  bodo: 'brx',
};

/** "eng", "Hindi" or "hi" to a BCP 47 tag; null when unknown. */
export function toLanguageTag(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (MARC_TO_BCP47[v]) return MARC_TO_BCP47[v];
  if (NAME_TO_BCP47[v]) return NAME_TO_BCP47[v];
  if (Object.values(MARC_TO_BCP47).includes(v) || Object.values(NAME_TO_BCP47).includes(v)) {
    return v;
  }
  return null;
}

const LANGUAGE_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(NAME_TO_BCP47).map(([name, tag]) => [tag, name[0]?.toUpperCase() + name.slice(1)]),
);
// Prefer the common spelling where two names map to one tag.
Object.assign(LANGUAGE_NAMES, { bn: 'Bengali', gu: 'Gujarati', or: 'Odia', mai: 'Maithili' });

/** "hi" to "Hindi", for display. Falls back to the tag itself. */
export function languageName(tag: string): string {
  return LANGUAGE_NAMES[tag] ?? (tag === 'fr' ? 'French' : tag === 'de' ? 'German' : tag);
}

// ---------------------------------------------------------------------------------------------
// Queues and jobs

export const CATALOG_QUEUE = 'catalog';
export const COVERS_QUEUE = 'catalog-covers';
export const ALL_QUEUES = [
  'system',
  CATALOG_QUEUE,
  COVERS_QUEUE,
  'notify',
  'activity',
  'recommendations',
  'webhooks',
  'sync',
] as const;

export const SEED_PAGE_JOB = 'seed-page';
export const IMPORT_CSV_JOB = 'import-csv';
export const ENRICH_ISBN_JOB = 'enrich-isbn';
export const FETCH_COVER_JOB = 'fetch-cover';
export const REPROCESS_RAW_JOB = 'reprocess-raw';

export const seedPageJobSchema = z.object({
  runId: z.uuid(),
  query: z.string().min(1),
  page: z.number().int().min(1),
  /** Open Library sort order; "readinglog" puts books people actually read first. */
  sort: z.string().optional(),
});
export type SeedPageJob = z.infer<typeof seedPageJobSchema>;

export const importCsvJobSchema = z.object({
  runId: z.uuid(),
  objectKey: z.string().min(1),
});
export type ImportCsvJob = z.infer<typeof importCsvJobSchema>;

export const enrichIsbnJobSchema = z.object({
  runId: z.uuid().optional(),
  isbn13: isbn13Schema,
});
export type EnrichIsbnJob = z.infer<typeof enrichIsbnJobSchema>;

/** Re-reads one saved Open Library answer with the current rules: updates, or removes, books. */
export const reprocessRawJobSchema = z.object({
  runId: z.uuid(),
  rawKey: z.string().startsWith('raw/open-library/search/'),
});
export type ReprocessRawJob = z.infer<typeof reprocessRawJobSchema>;

export const fetchCoverJobSchema = z.object({
  coverId: z.uuid(),
});
export type FetchCoverJob = z.infer<typeof fetchCoverJobSchema>;

// ---------------------------------------------------------------------------------------------
// API contracts

export const coverSchema = z.object({
  /** Same-origin paths, e.g. /covers/<id>/card.webp. Never a link to another site. */
  thumb: z.string(),
  card: z.string(),
  large: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  blurhash: z.string().nullable(),
});
export type Cover = z.infer<typeof coverSchema>;

export const editionSchema = z.object({
  id: z.uuid(),
  isbn13: z.string().nullable(),
  title: z.string().nullable(),
  publisher: z.string().nullable(),
  publishedYear: z.number().int().nullable(),
  pages: z.number().int().nullable(),
  format: z.string().nullable(),
  language: z.string(),
  cover: coverSchema.nullable(),
});
export type Edition = z.infer<typeof editionSchema>;

export const bookSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  kind: bookKindSchema,
  ageFrom: z.number().int(),
  ageTo: z.number().int(),
  language: z.string(),
  schoolClass: z.number().int().nullable(),
  cover: coverSchema.nullable(),
});
export type BookSummary = z.infer<typeof bookSummarySchema>;

export const bookDetailSchema = bookSummarySchema.extend({
  subtitle: z.string().nullable(),
  subjects: z.array(z.string()),
  ageSource: ageSourceSchema,
  schoolSubject: z.string().nullable(),
  firstPublished: z.number().int().nullable(),
  source: z.string(),
  sourceUrl: z.string().nullable(),
  fetchedAt: z.iso.datetime(),
  editions: z.array(editionSchema),
});
export type BookDetail = z.infer<typeof bookDetailSchema>;

export const bookListQuerySchema = z.object({
  /** A child's age: books whose range includes it. */
  age: z.coerce.number().int().min(READER_AGE_MIN).max(READER_AGE_MAX).optional(),
  kind: bookKindSchema.optional(),
  language: z.string().min(2).max(3).optional(),
  schoolClass: z.coerce.number().int().min(1).max(9).optional(),
  hasCover: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type BookListQuery = z.infer<typeof bookListQuerySchema>;

export const bookListResponseSchema = z.object({ books: z.array(bookSummarySchema) });
export type BookListResponse = z.infer<typeof bookListResponseSchema>;

/** GET /api/v1/search. An empty `q` with filters browses; a `q` that is an ISBN jumps to it. */
export const searchQuerySchema = z.object({
  q: z.string().trim().max(200).default(''),
  age: z.coerce.number().int().min(READER_AGE_MIN).max(READER_AGE_MAX).optional(),
  kind: bookKindSchema.optional(),
  language: z.string().min(2).max(3).optional(),
  schoolClass: z.coerce.number().int().min(1).max(9).optional(),
  page: z.coerce.number().int().min(1).max(50).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const searchResponseSchema = z.object({
  query: z.string(),
  /** Set when the query was read as an ISBN-13. */
  isbn: z.string().nullable(),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  results: z.array(bookSummarySchema),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

export const editionLookupResponseSchema = z.object({
  edition: editionSchema,
  book: bookSummarySchema,
});
export type EditionLookupResponse = z.infer<typeof editionLookupResponseSchema>;

export const IMPORT_KINDS = ['seed', 'csv', 'isbn', 'reprocess', 'places', 'pincodes'] as const;
export const IMPORT_STATUSES = ['running', 'done', 'failed'] as const;

export const importRunSchema = z.object({
  id: z.uuid(),
  kind: z.enum(IMPORT_KINDS),
  status: z.enum(IMPORT_STATUSES),
  label: z.string(),
  jobsTotal: z.number().int(),
  jobsDone: z.number().int(),
  seen: z.number().int(),
  added: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type ImportRun = z.infer<typeof importRunSchema>;

export const startSeedRequestSchema = z.object({
  /** Rough number of books to aim for; each search page gives up to 100. */
  target: z.number().int().min(100).max(50_000).default(5_000),
});

export const enrichIsbnsRequestSchema = z.object({
  isbns: z.array(z.string()).min(1).max(500),
});

export const failedJobSchema = z.object({
  id: z.string(),
  name: z.string(),
  data: z.unknown(),
  failedReason: z.string(),
  attemptsMade: z.number().int(),
  finishedOn: z.iso.datetime().nullable(),
});
export type FailedJob = z.infer<typeof failedJobSchema>;
