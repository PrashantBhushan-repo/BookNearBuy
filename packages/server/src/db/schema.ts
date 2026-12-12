import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

/** PostgreSQL's text-search document type; Drizzle has no built-in for it. */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/**
 * A point on the earth (PostGIS geography, WGS 84). Distances on it are in metres along the
 * earth's surface. Written and read with raw SQL (ST_MakePoint, ST_X/ST_Y), not through Drizzle.
 */
const geographyPoint = customType<{ data: string }>({
  dataType: () => 'geography(Point, 4326)',
});

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/** Small key/value table for application metadata. */
export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
});

/**
 * A work is "the book" (Matilda), whatever the printing. Every work is for readers aged 6 to 14:
 * the check constraint makes it impossible to store anything else.
 */
export const works = pgTable(
  'works',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stable, readable id for URLs: /books/matilda-ol45883w */
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    kind: text('kind').notNull(),
    ageFrom: smallint('age_from').notNull(),
    ageTo: smallint('age_to').notNull(),
    ageSource: text('age_source').notNull(),
    /** Main language of the work, BCP 47 ("en", "hi"). */
    language: text('language').notNull(),
    subjects: text('subjects')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Author names in order, copied here so search needs no join. Kept in step by upsertBook. */
    authorNames: text('author_names').notNull().default(''),
    /**
     * Search columns, computed by PostgreSQL from the columns above (functions in migration
     * 0004). The document weights title A, authors B, subjects C; the text feeds typo matching.
     */
    searchDocument: tsvector('search_document').generatedAlwaysAs(
      sql`catalog_search_document(title, author_names, subjects)`,
    ),
    searchText: text('search_text').generatedAlwaysAs(
      sql`catalog_search_text(title, author_names)`,
    ),
    schoolClass: smallint('school_class'),
    schoolSubject: text('school_subject'),
    firstPublished: smallint('first_published'),
    /** How many readers logged it at the source; orders lists until we have our own signals. */
    sourcePopularity: integer('source_popularity').notNull().default(0),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    sourceUrl: text('source_url'),
    /** Object-storage key of the raw record this row was built from, to re-process later. */
    rawKey: text('raw_key'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    /**
     * Set by an editor in the review tool. A hidden book is left out of every public list,
     * search and recommendation, and imports never bring it back. The reason is for the audit.
     */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    hiddenReason: text('hidden_reason'),
    /** When an editor last checked this book (approved, re-aged or hid it). */
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('works_source_ref_uq').on(t.source, t.sourceRef),
    index('works_age_idx').on(t.ageFrom, t.ageTo),
    index('works_class_idx').on(t.schoolClass),
    index('works_search_document_idx').using('gin', t.searchDocument),
    index('works_search_text_trgm_idx').using('gin', sql`${t.searchText} gin_trgm_ops`),
    check(
      'works_age_range_ck',
      sql`${t.ageFrom} >= 6 AND ${t.ageTo} <= 14 AND ${t.ageFrom} <= ${t.ageTo}`,
    ),
    check(
      'works_kind_ck',
      sql`${t.kind} IN ('fiction', 'picture-book', 'non-fiction', 'textbook', 'poetry', 'comics')`,
    ),
    check('works_age_source_ck', sql`${t.ageSource} IN ('source', 'rule', 'class', 'editor')`),
    check('works_class_ck', sql`${t.schoolClass} BETWEEN 1 AND 9`),
  ],
);

export const authors = pgTable('authors', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** Lower-case name without punctuation: "J. K. Rowling" and "J.K. Rowling" are one author. */
  nameKey: text('name_key').notNull().unique(),
  createdAt: createdAt(),
});

export const workAuthors = pgTable(
  'work_authors',
  {
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => authors.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workId, t.authorId] }),
    index('work_authors_author_idx').on(t.authorId),
  ],
);

/**
 * One printing of a work. ISBN-13 is the key when there is one; many Indian books (NCERT
 * textbooks, small publishers) have none, so it may be empty but is unique when present.
 */
export const editions = pgTable(
  'editions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    isbn13: text('isbn13').unique(),
    title: text('title'),
    publisher: text('publisher'),
    publishedYear: smallint('published_year'),
    pages: smallint('pages'),
    format: text('format'),
    language: text('language').notNull(),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('editions_source_ref_uq').on(t.source, t.sourceRef),
    index('editions_work_idx').on(t.workId),
    check('editions_isbn13_ck', sql`${t.isbn13} ~ '^97[89][0-9]{10}$'`),
  ],
);

/** A cover we copied into our own storage. The image itself never goes in the database. */
export const covers = pgTable(
  'covers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    editionId: uuid('edition_id')
      .notNull()
      .unique()
      .references(() => editions.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    /** Where we got it, e.g. https://covers.openlibrary.org/b/id/123-L.jpg?default=false */
    sourceUrl: text('source_url').notNull(),
    /** Prefix in object storage; sizes live at <prefix>/thumb.webp, card.webp, large.webp. */
    storagePrefix: text('storage_prefix'),
    width: smallint('width'),
    height: smallint('height'),
    blurhash: text('blurhash'),
    error: text('error'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('covers_status_ck', sql`${t.status} IN ('pending', 'stored', 'missing', 'failed')`),
  ],
);

/**
 * One import (a seed, a CSV file, a batch of ISBNs). Jobs add to the counters with
 * `counter = counter + n`, which stays correct when several jobs finish at once.
 */
export const importRuns = pgTable(
  'import_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('running'),
    label: text('label').notNull(),
    params: jsonb('params').notNull().default({}),
    jobsTotal: integer('jobs_total').notNull().default(0),
    jobsDone: integer('jobs_done').notNull().default(0),
    seen: integer('seen').notNull().default(0),
    added: integer('added').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'import_runs_kind_ck',
      sql`${t.kind} IN ('seed', 'csv', 'isbn', 'reprocess', 'places', 'pincodes')`,
    ),
    check('import_runs_status_ck', sql`${t.status} IN ('running', 'done', 'failed')`),
  ],
);

/**
 * A parent or guardian. Only adults have accounts; children get profiles under them (F5, next
 * feature). We keep the minimum: no phone, no address, no IP addresses.
 */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** As typed, for emails we send. */
    email: text('email').notNull(),
    /** Lower-case, trimmed: one account per address however it is capitalised. */
    emailKey: text('email_key').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    /** What we call them in emails and on the page; optional. */
    displayName: text('display_name'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    /**
     * DPDP Rules 2025, rule 10: the person consenting for a child must be an identifiable adult.
     * Recorded as a dated declaration for now; `adultCheck` says how it was checked, so a
     * stronger check (a DigiLocker age token) can be added before a public launch.
     */
    adultDeclaredAt: timestamp('adult_declared_at', { withTimezone: true }).notNull(),
    adultCheck: text('adult_check').notNull().default('self-declared'),
    /** Which version of the terms and privacy notice they accepted. */
    termsVersion: text('terms_version').notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** Editors may use the book review tool. Granted only with the admin token. */
    isAdmin: boolean('is_admin').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('accounts_adult_check_ck', sql`${t.adultCheck} IN ('self-declared', 'digilocker')`),
  ],
);

/**
 * A signed-in browser. The cookie holds a random token; only its SHA-256 hash is stored, so a
 * copy of this table cannot be used to sign in as anyone.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_account_idx').on(t.accountId)],
);

/** One-time links sent by email: confirm the address, or set a new password. Hashed, like sessions. */
export const emailTokens = pgTable(
  'email_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('email_tokens_account_idx').on(t.accountId),
    check('email_tokens_purpose_ck', sql`${t.purpose} IN ('verify-email', 'reset-password')`),
  ],
);

/**
 * A child, under a parent's account. Kept to what choosing books needs: no surname, no school
 * name, no photo, no exact birthday. Year of birth or school class gives the reading age.
 */
export const childProfiles = pgTable(
  'child_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** What the family calls them; shown only to the parent. */
    nickname: text('nickname').notNull(),
    birthYear: smallint('birth_year'),
    schoolClass: smallint('school_class'),
    schoolBoard: text('school_board'),
    readingLevel: text('reading_level'),
    languages: text('languages')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    interests: text('interests')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('child_profiles_account_idx').on(t.accountId),
    check('child_profiles_age_ck', sql`${t.birthYear} IS NOT NULL OR ${t.schoolClass} IS NOT NULL`),
    check('child_profiles_class_ck', sql`${t.schoolClass} BETWEEN 1 AND 9`),
  ],
);

/**
 * Every consent a parent gives, kept as a record: what for, which wording version, when given,
 * when withdrawn. DPDP Act section 9(1): no child data before the parent's consent; section 6:
 * consent can be withdrawn as easily as it was given.
 */
export const consents = pgTable(
  'consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    childId: uuid('child_id').references(() => childProfiles.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    version: text('version').notNull(),
    givenAt: timestamp('given_at', { withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  },
  (t) => [
    index('consents_account_idx').on(t.accountId),
    check('consents_purpose_ck', sql`${t.purpose} IN ('child-profile')`),
  ],
);

/** Anonymous counts per book per day. No person, visit or device is stored. */
export const bookDailyStats = pgTable(
  'book_daily_stats',
  {
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    views: integer('views').notNull().default(0),
    searchClicks: integer('search_clicks').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.workId, t.day] }), index('book_daily_stats_day_idx').on(t.day)],
);

/**
 * How often two books were opened in the same visit, counted across everyone. Stored once per
 * pair with the smaller id first, so (A, B) and (B, A) are the same row.
 */
export const bookPairs = pgTable(
  'book_pairs',
  {
    workA: uuid('work_a')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    workB: uuid('work_b')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    together: integer('together').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workA, t.workB] }),
    index('book_pairs_b_idx').on(t.workB),
    check('book_pairs_order_ck', sql`${t.workA} < ${t.workB}`),
  ],
);

/**
 * Audit trail of the review tool: who changed which book, how, and why. Rows are never edited.
 * `reviewer` is the editor's account id, or "token" for changes made with ADMIN_API_TOKEN.
 */
export const bookReviews = pgTable(
  'book_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    ageFrom: smallint('age_from'),
    ageTo: smallint('age_to'),
    reason: text('reason'),
    reviewer: text('reviewer').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('book_reviews_work_idx').on(t.workId, t.createdAt),
    check('book_reviews_action_ck', sql`${t.action} IN ('approve', 'set-age', 'hide', 'unhide')`),
  ],
);

/**
 * One embedding per book (R3): its text as 384 numbers from a multilingual model, so books about
 * the same things are close. Written only by the ML service's background job. `text_hash`
 * covers the text and the model, so a book is embedded again only when either changes.
 */
export const workEmbeddings = pgTable('work_embeddings', {
  workId: uuid('work_id')
    .primaryKey()
    .references(() => works.id, { onDelete: 'cascade' }),
  model: text('model').notNull(),
  textHash: text('text_hash').notNull(),
  embedding: vector('embedding', { dimensions: 384 }).notNull(),
  updatedAt: updatedAt(),
});

/**
 * "More like this", precomputed by the ML service from the embeddings: for each book, the
 * closest books whose reading ages overlap, best first. Replaced in full by each refresh.
 */
export const workSimilar = pgTable(
  'work_similar',
  {
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    similarId: uuid('similar_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    rank: smallint('rank').notNull(),
    score: real('score').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workId, t.similarId] }),
    index('work_similar_rank_idx').on(t.workId, t.rank),
  ],
);

/**
 * "Readers of this also read" (R4): item-to-item lists built by the ML service from how many
 * public goodbooks-10k readers shelved both books. Anonymous counts only: no child's history is
 * involved. Replaced in one transaction by the daily content refresh.
 */
export const workAlsoRead = pgTable(
  'work_also_read',
  {
    workId: uuid('work_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    otherId: uuid('other_id')
      .notNull()
      .references(() => works.id, { onDelete: 'cascade' }),
    rank: smallint('rank').notNull(),
    together: integer('together').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workId, t.otherId] }),
    index('work_also_read_rank_idx').on(t.workId, t.rank),
  ],
);

/**
 * Online experiments (R7): per day, experiment and variant, how often a shelf was shown and how
 * often a book on it was clicked. Two totals, nothing per person, visit or device.
 */
export const experimentDaily = pgTable(
  'experiment_daily',
  {
    day: date('day').notNull(),
    experiment: text('experiment').notNull(),
    variant: text('variant').notNull(),
    impressions: integer('impressions').notNull().default(0),
    clicks: integer('clicks').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.experiment, t.variant] })],
);

/**
 * Places that lend, sell or rent books (N1): libraries, bookshops, book stalls, and later online
 * sellers and rental services. Physical places have a location; online ones do not.
 * Places from OpenStreetMap keep source 'osm' and their OSM id, and are licensed under the ODbL.
 */
export const providers = pgTable(
  'providers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Readable, stable id for URLs: /places/crossword-bookstore-dharampeth-n123 */
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    location: geographyPoint('location'),
    address: text('address'),
    area: text('area'),
    city: text('city'),
    state: text('state'),
    pincode: text('pincode'),
    phone: text('phone'),
    website: text('website'),
    /** As given by the source, e.g. OpenStreetMap's "Mo-Sa 10:00-20:00". */
    openingHours: text('opening_hours'),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    /** When the source last changed this place (OpenStreetMap's edit time). */
    sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }),
    /** When we last read it from the source. */
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }).notNull().defaultNow(),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('providers_source_ref_idx').on(t.source, t.sourceRef),
    index('providers_location_idx').using('gist', t.location),
    index('providers_kind_idx').on(t.kind),
    check(
      'providers_kind_ck',
      sql`${t.kind} IN ('library', 'bookstore', 'stall', 'online-new', 'online-used', 'rental')`,
    ),
  ],
);

/**
 * Indian PIN codes with an estimated centre (GeoNames, CC BY 4.0), so a family can type a PIN
 * code instead of sharing their exact location. Averaged over the post offices of each PIN code.
 */
export const pincodes = pgTable('pincodes', {
  pincode: text('pincode').primaryKey(),
  place: text('place').notNull(),
  district: text('district'),
  state: text('state'),
  location: geographyPoint('location').notNull(),
});

/**
 * One way to get one edition at one place (stage N2): borrow, buy new or used, or rent.
 * One row per place, edition and type. Written only through `upsertOffers` / `updateOffer`.
 * Money is whole paise.
 */
export const offers = pgTable(
  'offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    pricePaise: integer('price_paise').notNull(),
    depositPaise: integer('deposit_paise'),
    rentalDays: smallint('rental_days'),
    condition: text('condition'),
    copies: smallint('copies'),
    inStock: boolean('in_stock').notNull().default(true),
    note: text('note'),
    /**
     * This book on the place's own website (N7). "Go to seller" uses it only when it is on the
     * same site as the place's `website`; otherwise families go to the website itself.
     */
    url: text('url'),
    /** portal, csv, webhook or sync: how this offer reached us. */
    source: text('source').notNull(),
    /** When the place last changed the offer (a new price, stock). */
    sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }).notNull(),
    /** When the place last told us it is still right, even without a change. */
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('offers_provider_edition_type_uq').on(t.providerId, t.editionId, t.type),
    index('offers_edition_idx').on(t.editionId),
    check('offers_type_ck', sql`${t.type} IN ('borrow', 'new', 'used', 'rent')`),
    check('offers_source_ck', sql`${t.source} IN ('portal', 'csv', 'webhook', 'sync')`),
    check(
      'offers_condition_ck',
      sql`${t.condition} IS NULL OR ${t.condition} IN ('like-new', 'good', 'fair')`,
    ),
    check('offers_price_ck', sql`${t.pricePaise} >= 0 AND coalesce(${t.depositPaise}, 0) >= 0`),
    check('offers_rent_ck', sql`${t.type} <> 'rent' OR ${t.rentalDays} IS NOT NULL`),
    check('offers_used_ck', sql`${t.type} <> 'used' OR ${t.condition} IS NOT NULL`),
  ],
);

/**
 * How many families we sent to each place, per day, book and action (N7): "directions" or
 * "website". Totals only: no visit, browser, account or address is part of a row.
 * Filled by the worker from Redis day hashes; kept 400 days.
 */
export const outboundDaily = pgTable(
  'outbound_daily',
  {
    day: date('day').notNull(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    editionId: uuid('edition_id')
      .notNull()
      .references(() => editions.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    clicks: integer('clicks').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.providerId, t.editionId, t.action] }),
    index('outbound_daily_provider_idx').on(t.providerId, t.day),
    check('outbound_daily_action_ck', sql`${t.action} IN ('directions', 'website')`),
  ],
);

/** Who may manage a place's offers. Granted when an editor approves a claim. */
export const providerMembers = pgTable(
  'provider_members',
  {
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('owner'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.providerId] }),
    index('provider_members_provider_idx').on(t.providerId),
    check('provider_members_role_ck', sql`${t.role} IN ('owner', 'staff')`),
  ],
);

/**
 * A request to manage a place: one already in our list (`provider_id`), or a new one described
 * in `new_place`. An editor approves or rejects it; nothing is public until then.
 */
export const providerClaims = pgTable(
  'provider_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id').references(() => providers.id, { onDelete: 'cascade' }),
    newPlace: jsonb('new_place'),
    role: text('role').notNull(),
    status: text('status').notNull().default('pending'),
    reason: text('reason'),
    decidedBy: uuid('decided_by').references(() => accounts.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('provider_claims_status_idx').on(t.status, t.createdAt),
    index('provider_claims_account_idx').on(t.accountId),
    check('provider_claims_status_ck', sql`${t.status} IN ('pending', 'approved', 'rejected')`),
    check(
      'provider_claims_target_ck',
      sql`(${t.providerId} IS NULL) <> (${t.newPlace} IS NULL) OR ${t.status} = 'approved'`,
    ),
  ],
);

/**
 * One stock file a place uploaded (N3). The file itself is in object storage; this row says
 * what happened to each part of it, so the portal can show the shop exactly what to fix.
 */
export const stockImports = pgTable(
  'stock_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** Who uploaded it; kept if they later delete their account, as an anonymous upload. */
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    fileName: text('file_name').notNull(),
    fileType: text('file_type').notNull(),
    objectKey: text('object_key').notNull(),
    fullStock: boolean('full_stock').notNull().default(false),
    status: text('status').notNull().default('queued'),
    rowsTotal: integer('rows_total').notNull().default(0),
    added: integer('added').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    waiting: integer('waiting').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    markedOut: integer('marked_out').notNull().default(0),
    note: text('note'),
    problems: jsonb('problems').notNull().default([]),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('stock_imports_provider_idx').on(t.providerId, t.createdAt),
    check('stock_imports_type_ck', sql`${t.fileType} IN ('csv', 'xlsx')`),
    check('stock_imports_status_ck', sql`${t.status} IN ('queued', 'running', 'done', 'failed')`),
  ],
);

/**
 * A place's webhook address (N4). The signing secret is not stored: it is derived from the
 * server's WEBHOOK_SIGNING_KEY, this id and `secret_version`, so "make a new secret" only bumps
 * the version and a copy of this table reveals no secret.
 */
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  providerId: uuid('provider_id')
    .notNull()
    .unique()
    .references(() => providers.id, { onDelete: 'cascade' }),
  secretVersion: integer('secret_version').notNull().default(1),
  /** Who connected it; kept, as anonymous, if they later delete their account. */
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  rotatedAt: timestamp('rotated_at', { withTimezone: true }),
});

/** One signed message from a partner, kept so the place can see what happened to it. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    /** The partner's own id for the message: the same id twice is one delivery. */
    eventId: text('event_id').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('queued'),
    offersTotal: integer('offers_total').notNull().default(0),
    added: integer('added').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    older: integer('older').notNull().default(0),
    waiting: integer('waiting').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    problems: jsonb('problems').notNull().default([]),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    unique('webhook_deliveries_event_uq').on(t.endpointId, t.eventId),
    index('webhook_deliveries_provider_idx').on(t.providerId, t.receivedAt),
    check(
      'webhook_deliveries_status_ck',
      sql`${t.status} IN ('queued', 'running', 'done', 'failed')`,
    ),
  ],
);

/**
 * A partner feed the worker pulls on a schedule (N5). Added by editors only, because the worker
 * fetches the URL. `next_run_at` is moved forward when a run is claimed, so a run is queued once
 * however many workers look.
 */
export const providerSyncs = pgTable(
  'provider_syncs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    format: text('format').notNull(),
    url: text('url').notNull(),
    intervalMinutes: integer('interval_minutes').notNull().default(360),
    enabled: boolean('enabled').notNull().default(true),
    /** The feed's ETag from the last full read: unchanged feeds answer 304. */
    etag: text('etag'),
    lastStatus: text('last_status'),
    lastError: text('last_error'),
    lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
    lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull().defaultNow(),
    seen: integer('seen').notNull().default(0),
    added: integer('added').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    markedOut: integer('marked_out').notNull().default(0),
    waiting: integer('waiting').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique('provider_syncs_url_uq').on(t.providerId, t.url),
    index('provider_syncs_due_idx').on(t.nextRunAt),
    check('provider_syncs_format_ck', sql`${t.format} IN ('offers-feed', 'library-holdings')`),
    check(
      'provider_syncs_status_ck',
      sql`${t.lastStatus} IS NULL OR ${t.lastStatus} IN ('ok', 'not-modified', 'failed')`,
    ),
    check('provider_syncs_interval_ck', sql`${t.intervalMinutes} BETWEEN 15 AND 1440`),
  ],
);
