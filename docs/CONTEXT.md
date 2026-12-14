# BookNearBuy: running context file

Living document. Append new context, decisions and changes to the **Context log** at the bottom
whenever the owner shares something new. Architecture rules and conventions are in `/CLAUDE.md`.

## How we are building it
Two phases, each made of multiple stages, done **one stage at a time, in order**:

1. **Phase 1: Book recommendation system** (home page shows books picked per user).
2. **Phase 2: Near Buy** (show the nearest providers of a book, then cheapest, then redirect).

Playbook stage order: Foundation F1-F5, then Part 1 R1-R8, then Part 2 N1-N8, then Launch L1-L2.
(R8 needs Part 2's N6 first. Foundation F1-F5 is shared by both phases.)

Stage workflow: fresh session per stage, plan first (plan mode for big stages), build only that
stage, run the "Done when" checks, commit (`stage F1: ...`), then read `docs/LEARNINGS.md`.
If a stage goes wrong: reset to the last commit and restart with a clearer prompt.
Stage prompts are saved in `docs/stages/` as each stage begins.

## Tech stack rationale
Best for: one developer, learning while building, ~2,000 providers, portfolio aimed at
production-grade AI and full-stack roles. TypeScript for the product, Python for ML,
PostgreSQL for nearly all data.

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js + React + TypeScript + Tailwind | Server rendering gives fast book pages and SEO ("Clean Code price near me"); most in-demand React framework; shares types with backend |
| UI parts | Radix primitives + own design system, MapLibre GL | Radix gives accessible menus/dialogs without imposing a look (UI doesn't feel templated); MapLibre is fully restylable, no per-load map fees |
| Backend API | NestJS on Fastify adapter | Built-in structure (modules, DI, guards) suits a modular monolith of ~10 modules; Fastify adds speed and schema validation |
| Background jobs | BullMQ (Node workers) | Retries, backoff, scheduled jobs, failed-jobs view built in; runs on existing Redis |
| ML service | Python + FastAPI, sentence-transformers, implicit (ALS), LightGBM | All serious recsys libraries are Python; FastAPI is light and fast |
| Database | PostgreSQL + PostGIS + pgvector + pg_trgm | One DB for relational data, nearest-provider geo queries, similar-book vector search, typo-tolerant text search |
| Cache/queues/events | Redis | Search/feed cache (sorted sets), BullMQ queues, Redis Streams for activity events, rate limiting, webhook duplicate checks |
| File storage | S3 (SeaweedFS locally) | CSV/Excel uploads, raw provider data, covers; presigned uploads keep big files off the API |
| ORM | Drizzle + raw SQL | Close to SQL; PostGIS/pgvector queries are custom SQL anyway |
| Validation | Zod | One schema validates API input, CSV rows, webhooks, and yields TS types |
| Testing | Vitest, Testcontainers, Playwright, pytest | Tests run against real Postgres so PostGIS/pgvector behave like production |
| Infra | Docker Compose locally, then AWS (ECS/RDS) or Google Cloud (Cloud Run/Cloud SQL) | Same containers local and cloud |

### Why this combination works
1. **One language for the product** (web, API, workers in TypeScript): types like `BookOffer` defined once; removes frontend/backend data-shape mismatch bugs.
2. **Python only where it clearly wins** (ML), in its own service, talking via Redis and the DB; never in a user request path.
3. **One database instead of four:**
   - Users/offers/providers: PostgreSQL
   - Nearest provider: PostGIS (instead of a geo service)
   - Similar books: pgvector (instead of Pinecone/Weaviate)
   - Typo-tolerant search: pg_trgm + full-text (instead of Elasticsearch)
   At 1-2M inventory rows and ~10k books Postgres handles all four; one backup; one query can answer "similar books in stock within 5 km".
4. **Redis does five jobs:** caching, queues, event streams, rate limiting, duplicate-event detection.
5. **Matches career goals:** Next.js, NestJS, Postgres, Redis, Docker, Python ML service; two-stage recommender (LightGBM ranking + pgvector) shows real ML engineering.

### Deliberately left out (for now)
| Tool | Why not yet | Add when |
|---|---|---|
| Microservices | More deploy/network/debug work for one dev | Separate teams own separate modules |
| Kafka | Heavy; BullMQ + Redis Streams cover volume | Millions of events/hour or many consumers of one stream |
| Elasticsearch/OpenSearch | Postgres search is enough at ~10k books | Search quality/volume clearly outgrows Postgres |
| Pinecone (vector DB) | pgvector handles ~100k vectors, keeps vectors next to stock and location | Tens of millions of vectors |
| Kubernetes | Too much ops; ECS or Cloud Run simpler | Many services and a team to run them |
| Spring Boot (Java) | Third language, no gain at this scale | Joining a Java team |

### Honest trade-offs
- **NestJS vs Express:** NestJS takes 1-2 weeks to learn but keeps a large codebase organised. Express + TypeScript + Zod is a fine alternative if much faster; architecture matters more than framework.
- **Two languages:** Python service adds small ops work; keep it one FastAPI service, called by workers, never during a user request.
- **Postgres doing everything:** right for this scale; upgrade path is read replica, then separate search engine, without a rewrite.

**One-line answer:** Next.js + NestJS/Fastify + BullMQ in TypeScript for the product, a Python FastAPI service for ML, PostgreSQL (PostGIS + pgvector + pg_trgm) + Redis for data.

## Key design targets (from the playbook)
- **Recommendation pipeline:** events -> Redis Stream -> event worker -> events table -> ML service
  (candidates: content ANN, ALS/co-occurrence, popularity, session -> LightGBM LambdaRank ->
  MMR diversity re-rank) -> Redis feed cache `feed:user:{id}` -> home shelves in ms.
- **Near Buy pipeline:** `GET /editions/:id/offers?lat&lng` -> Redis compare cache -> PostGIS
  (ST_DWithin + KNN) -> ranking (availability -> distance band 0-2/2-5/5-10/10+ km -> price ->
  freshness) -> top 10-15 -> `GET /r/:offerId` logs click, 302s to provider.
- **Provider data ingestion (always background):** dashboard, CSV/Excel, webhook, API/feed pull
  -> BullMQ -> validate, match ISBN, `OffersService.upsert()` (the single write path) -> Postgres -> clear cache.
- **Design direction "The Reading Room":** warm paper `#F4EFE6`, ink `#1B1A17`, library green
  `#1F5B45` accent, vermilion `#C2412D` sparingly; Fraunces/Newsreader serif + Plex/Instrument
  Sans; index-card provider results; dark theme "Night reading". Full rules go to `docs/DESIGN.md` in F2.

## Stage checklist
- [x] F1 Repo, Docker, DB setup (done 2026-12-02, CI green)
- [x] F2 Design system and app shell (done 2026-12-02, CI green)
- [x] F3 Book catalogue and import (done 2026-12-02, CI green)
- [x] F4 Search (done 2026-12-02, CI green)
- [x] F5 Users, onboarding, activity events (done 2026-12-07)
- [x] R1 Training data and eval harness (built 2026-12-07)
- [x] R2 Cold start and popularity (built 2026-12-07)
- [x] A Book review tool for editors (done 2026-12-07)
- [x] R3 Content-based (embeddings) (done 2026-12-07)
- [x] R4 Collaborative filtering (built 2026-12-10)
- [x] R5 Hybrid ranking and diversity (built 2026-12-11)
- [x] R6 Feed serving and home page (built 2026-12-11)
- [x] R7 Experiments and monitoring (built 2026-12-11)
- [x] N1 Provider directory and PostGIS
- [x] N2 Offers and provider portal
- [x] N3 CSV/Excel import
- [x] N4 Webhooks
- [x] N5 Scheduled sync, online sellers, rentals
- [x] N6 Ranking engine and compare page
- [x] N7 Redirect and click tracking (built 2026-12-12)
- [x] R8 Local availability in recommendations (built 2026-12-14)
- [x] N8 Hardening (built 2026-12-14)
- [ ] L1 Deployment
- [ ] L2 Portfolio polish

## Drift-correction prompts
- Drift: "Stop. Re-read CLAUDE.md, docs/STATUS.md and docs/DESIGN.md. You are only doing Stage <X>.
  Do not add features from later stages. Keep the request path free of provider and ML calls.
  Reuse packages/ui components and design tokens. Then continue."
- Generic UI: compare the screen against docs/DESIGN.md, list every rule broken, redesign as an
  editorial bookshop designer would, show before/after Playwright screenshots.

## Book metadata and cover images (applies mainly to F3, also N3/N5)
Fetch each book once from open or licensed sources, normalise, store our own copy: text in
PostgreSQL, images in object storage (SeaweedFS locally, S3/GCS later) behind a CDN. **The screen
never calls an outside site at view time. Never hotlink.**

### Sources
| Source | Gives | Cost / notes |
|---|---|---|
| Open Library (Internet Archive) | Title, authors, ISBNs, subjects, publisher, pages, covers | Free. Monthly bulk dumps (millions of records) + Covers API. Best starting point |
| Google Books API | Description, categories, ratings, thumbnail, language | Free with API key + daily quota. Terms limit long-term caching and require attribution: check |
| Provider feeds (bookstores, libraries) | Own title, price, stock, often cover | Free; fills gaps for Indian/regional books |
| ISBNdb, Bowker, publisher ONIX feeds | Cleaner, fuller records | Paid; later only if needed |
| Amazon / Flipkart affiliate APIs | Product data, images | Only if accepted to the programme, display + redirect only; eligibility unverified |

Open Library and Google Books are patchy for Indian and regional-language books; provider feeds fill that gap.

### Enrichment pipeline
```text
Search/page needs ISBN-13 -> in my DB? yes -> serve (Redis -> Postgres)
                              no -> queue job enrich-book(isbn)
   -> Open Library -> Google Books -> provider feed (fallback order)
   -> merge field by field (priority: provider > Open Library > Google)
   -> save raw JSON to S3 (re-process later)
   -> upsert clean row into Postgres (works / editions / authors)
   -> download cover once -> resize -> store -> save key in DB
```
- ISBN-13 is the key; convert ISBN-10 to ISBN-13 before anything else.
- Fetch lazily on first need; nightly job backfills the rest from dumps.
- Store `source` and `fetched_at` on every field so stale data can be refreshed and traced.
- Generate a placeholder cover (title + colour) when no image exists.

### Storage
| Data | Store |
|---|---|
| Clean metadata | PostgreSQL (pg_trgm search, pgvector embeddings) |
| Raw API responses | S3/GCS/SeaweedFS as JSON |
| Cover images | S3/GCS (SeaweedFS locally) + CDN |
| Hot book pages and feeds | Redis |

Covers: `covers/{isbn13}/thumb.webp` (~150px), `card.webp` (~300px), `large.webp` (~600px);
WebP or AVIF, resized with `sharp` in a BullMQ worker. DB stores only key, dimensions and a
**blurhash**, never the image. ~100k books x 3 sizes x ~30 KB is roughly 10 GB.

### What companies typically do (common pattern; no company's internals verified)
| Company type | Typical approach |
|---|---|
| Marketplaces (Amazon, Flipkart) | Sellers/publishers upload images; company keeps its own catalogue; images in object storage, resized to variants, served via CDN |
| Aggregators (Trivago-style) | Partner feeds supply images; copied to own storage or an image proxy (Cloudinary, imgix), served from CDN |
| Open Library | Covers stored and served from Internet Archive infrastructure |
| Everyone | Database for metadata, object storage for files, CDN in front, cache for hot reads |

### Legal
Cover images are copyrighted; Open Library covers are user-uploaded with varying licences.
Portfolio: Open Library + Google Books with attribution is fine. Real launch: prefer
partner-supplied covers, or link Google Books thumbnails with attribution. Check each source's
terms before copying images. Record everything in `docs/DATA_SOURCES.md`.

### Build order for this
1. Fetch from Open Library, then Google Books on a new ISBN. 2. Metadata in Postgres, covers in
SeaweedFS. 3. Resize to 3 WebP sizes in a BullMQ worker. 4. CDN at deploy time.

## Standing policy: use every free source, every method
Owner decision: in **any stage**, use all possible **free** resources, APIs and outside sources
wherever they help, for the book catalogue and other data. All ingestion methods are welcome:
- CSV / Excel files and public bulk dumps (Open Library dumps, goodbooks-10k, Kaggle/open datasets, data.gov.in, Wikidata/Wikipedia/Project Gutenberg metadata, OpenStreetMap)
- Free APIs (Open Library, Google Books free quota, Internet Archive, Wikidata, Overpass/Nominatim within usage policy, free geocoding/PIN-code datasets)
- Crawling/scraping, **only where robots.txt and the site's terms allow it** (polite rate limit,
  identifiable User-Agent, cache raw pages, record the permission basis in `docs/DATA_SOURCES.md`).
  Sites that forbid it are skipped; use their official API, a licensed feed or a partner arrangement instead.
- Manual dashboard entry/editing (admin and provider portal) and partner feeds/webhooks
For every source: record licence, attribution, rate limits and permitted caching in
`docs/DATA_SOURCES.md`, keep `source` + `fetched_at` per record, and prefer free tiers first.
This refines (does not remove) the architecture rule "no scraping of sites whose terms forbid it".

## Context log (append new items, newest last)
- 2026-11-30: Initial context saved. Build in 2 phases (1: recommendations, 2: nearest + cheapest
  book), stage by stage, per the BookNearBuy playbook and the tech stack above.
- 2026-11-30: Added book metadata + cover enrichment pipeline (Open Library -> Google Books ->
  provider feed, raw JSON to S3, 3 WebP sizes + blurhash, no hotlinking, lazy fetch + nightly backfill).
- 2026-11-30: Standing policy: use all free sources and every ingestion method (CSV, free APIs,
  dumps, permitted crawling, dashboard, feeds) in any stage; crawl only where terms allow.
- 2026-12-01: Project renamed from BookNear to **BookNearBuy** everywhere (docs, code, UI copy).
- 2026-12-01: Backend framework confirmed: **NestJS** (Fastify adapter), not Express. Reasons: ~10-module
  modular monolith fits NestJS modules + DI, workers reuse services via DI, easier testing, portfolio value.
- 2026-12-01: Stage F1 built. SeaweedFS replaces MinIO (official MinIO images removed in Sept 2026);
  added `packages/server` (config, DB + migrations, Redis) shared by API and worker; TypeScript 6,
  ESLint 10, PostGIS 16-3.6 image. Details in `docs/LEARNINGS.md`.
- 2026-12-02: F1 committed and pushed to GitHub (`PrashantBhushan-repo/BookNearBuy`); CI passed. Starting F2.
- 2026-12-02: **Audience narrowed to children aged 6 to 14** (owner decision). All books, seed data,
  shelves and copy are children's books with a reading age. Onboarding asks age or class, school
  board, reading level, language and genres instead of field of study and competitive exams.
  Accounts will belong to a parent or guardian with child profiles (DPDP Act 2023: verifiable
  parental consent, no tracking or targeted ads aimed at children); check this when designing
  F5 (auth) and the R stages (events and recommendations). F2 sample data switched to real
  children's books, each ISBN checked on Open Library.
- 2026-12-02: F2 pushed, CI green. F3 built: 6,558 children's books (Open Library seed plus 906
  NCERT textbooks), covers copied to our storage, reading-age rules that exclude mature topics, a
  `reprocess` job, admin routes behind `ADMIN_API_TOKEN`. Sources in `docs/DATA_SOURCES.md`.
- 2026-12-02: F3 CI green after fixing a test-image race. F4 built: PostgreSQL full-text plus
  trigram search (typos, accents, Hindi), Redis cache, `GET /api/v1/search`, OpenAPI at
  `/api/v1/openapi.json`, search page with filters. Book language and clipped ages fixed.
- 2026-12-07: Owner: work feature by feature from now on (branch from main, merge when done).
  F5 split into parent accounts, child profiles, activity events. Owner chose email + password
  for parents. DPDP rule 10 and section 9 read: adults only, verifiable parental consent, and no
  tracking or behavioural monitoring of children even with consent (affects F5 feature 3 and R).
- 2026-12-07: F5 feature 1 merged. Feature 2 built: child profiles with recorded consent, shelves
  from declared data only, data export and account deletion.
- 2026-12-07: Activity policy (owner asked Claude to choose): options 1 + 3. Never record an
  individual child's or person's behaviour; only anonymous counts (views, search clicks, books
  opened in the same visit). Personalisation for children only from the declared profile. Binding
  for the R stages: no per-user histories without raising it with the owner first.
- 2026-12-07: F5 done (three features merged). R1 built: goodbooks-10k (CC BY-SA 4.0) matched to
  1,160 of our children's books; evaluation of a home page from a declared profile and of "also
  opened" from one book. The pipeline in "Key design targets" changes accordingly: no per-user
  events table; candidates come from content, anonymous co-occurrence and popularity.
- 2026-12-07: R1 merged. R2 built: popularity blend and cold-start profile recommender, lists
  precomputed into Redis by the ML service (worker triggers hourly), served by the API. A second
  Claude session had worked in the same folder; its work is saved on `wip/other-session-r2`.
  Child-safety fix: adult-audience tags and an editorial adult list exclude books.
- 2026-12-12: N7 built: `/r/:offerId` redirects (directions, or the book on the seller's own
  site), no referrer, counted only as anonymous daily totals per place and book (never under GPC);
  offers gained an optional `url` through every write path; shops see "Sent your way" in the portal.
- 2026-12-14: R8 built in a separate worktree (other sessions open in the main folder): fresh
  nearby stock (5 km, per-source freshness limits) as notes on shelves, "On a shelf near you" and
  "Borrow free nearby", the `local-boost` experiment (lift up to 3 places), and N7 trips counting
  towards popularity. Live PostGIS query instead of a precomputed availability table (8 ms).
- 2026-12-14: N8 started, split into 4 features (docs/stages/N8.md). Feature 1: the API trusts
  X-Forwarded-For only from TRUSTED_PROXIES (before, every visitor shared the website's address
  and one rate limit), daily-salted address keys, click limits, CSP with nonce and security
  headers; experiment clicks from the website were getting 404 since R7 (fixed). Feature 2: feeds
  connect only to the checked address (DNS rebinding). Feature 3: JSON logs, request ids,
  OpenTelemetry website → API → worker with redaction, Jaeger locally. Feature 4: `pnpm
  load-test`, every p95 target met; book details cut from three queries to one round trip.
