# BookNearBuy: status

## Current stage
**R2 (cold start and popularity): built 2026-12-07** on `feature/r2-cold-start-popularity`.
F1 to F5 and R1 are done. Next: R3 (content-based recommendations with embeddings).

Work happens feature by feature on `feature/...` branches, merged into `main` when complete and
CI is green.

Audience: children aged 6 to 14 (decided 2026-12-02). Every book has a reading age.

## What exists
| Part | What it does now |
|---|---|
| `apps/web` | Parent sign-up, sign-in, email confirmation, password reset, account page and privacy notice. Children's profiles (add with consent, edit, delete), "Books for <name>" shelves limited to the child's age, data download and account deletion. Anonymous view and search-click counts (none with Global Privacy Control), "Most opened this week" and "Families who opened this also opened". Home shelves, book pages and **search** (typos forgiven, filters for age, kind, language, class, pages of results) read the **real catalogue** through the API, with sample books if the API is down. Shops and prices are still **sample data**. Covers come from our own storage through `/covers/*`. `/status` shows API, DB and Redis health |
| `apps/api` | NestJS + Fastify. Recommendations from Redis: `GET /recommendations/popular?age=`, `GET /recommendations/children/:id` (own child only, shelves from the declared profile). Anonymous activity: `POST /activity` (to a Redis stream), `GET /trending`, `GET /books/:slug/related`. Children: `/children` (list, add with consent, change, delete; own family only). Data rights: `/account/export`, `/account/delete`. Accounts: `/auth/signup`, `verify-email`, `resend-verification`, `login`, `logout`, `me`, `forgot-password`, `reset-password` (session cookie, rate limits, same-site check). Public: `GET /api/v1/health`, `/search` (cached in Redis for 2 minutes), `/books` (filters: age, kind, language, schoolClass, hasCover), `/books/:slug`, `/editions/:isbn`, `/covers/:editionId/:size.webp`, and `/openapi.json` (OpenAPI 3.1 description of the public routes). Admin (bearer `ADMIN_API_TOKEN`): start a seed, CSV import, ISBN lookups, reprocess; list imports; failed jobs per queue, retry one |
| `apps/worker` | NestJS (no HTTP) + BullMQ. Queue `catalog`: seed pages, CSV imports, ISBN lookups, reprocessing (Open Library at about one request a second). Queue `catalog-covers`: copies each cover once into 3 WebP sizes plus a blurhash. Queue `notify`: sends account emails over SMTP. Queue `activity`: every 10 s turns raw events into anonymous counts and deletes them; nightly prune. Queue `recommendations`: asks the ML service to rebuild the lists at start-up and every hour. Heartbeat on `system` |
| `services/ml` | FastAPI: `GET /health`, `POST /feeds/rebuild` (recomputes every recommendation list into Redis, about 2 s; called by the worker). Offline work: `pnpm ml:data` builds the R1 dataset (our catalogue + goodbooks-10k), `pnpm ml:eval` scores recommenders and writes `services/ml/reports/r1-baselines.md`; `uv run python -m app.eval.tune_r2` tunes R2 and writes `services/ml/models/r2-params.json` and `reports/r2-popularity.md` |
| `packages/shared` | Zod schemas and types used by web, API and worker: catalogue contracts, ISBN and language helpers, job definitions |
| `packages/server` | Env validation, database and migrations, Redis, object storage (S3 API), health checks, queue defaults, test containers, and the catalogue: reading-age rules, the single write path `upsertBook`, read queries, search, seed plan |
| `packages/ui` | Design system: tokens, fonts, light and dark themes, components. Rules in `docs/DESIGN.md` |
| `services/mock-partners` | Placeholder (N4, N5) |
| Database | PostgreSQL 16 with PostGIS, pgvector, pg_trgm, unaccent. Tables `works`, `editions`, `authors`, `work_authors`, `covers`, `import_runs`, `accounts`, `sessions`, `email_tokens`, `child_profiles`, `consents`, `book_daily_stats`, `book_pairs`, `app_meta`. The database refuses reading ages outside 6 to 14. Search columns on `works` (full-text document and trigram text), kept up to date by PostgreSQL |
| Catalogue (local, 2026-12-02) | 6,558 children's books: 5,652 from Open Library, 906 NCERT textbooks (classes 1 to 9, 23 languages); 6,607 editions, 3,912 authors. Covers were still downloading at the time of writing |
| `seed/catalog/` | `ncert-textbooks.csv`, built by `scripts/build-ncert-csv.mjs` |
| CI | `.github/workflows/ci.yml`: format, lint, type-check, tests, build, then Playwright + axe |

Where the data comes from, and the rules we follow for each source: `docs/DATA_SOURCES.md`.

## First-time setup
Needs Node 24, Docker Desktop (running), pnpm 12 (`npm i -g pnpm@12`) and uv
(`winget install astral-sh.uv`). Open a **new terminal** after installing uv so it is on PATH.

```powershell
Copy-Item .env.example .env     # skip if .env exists; it needs ADMIN_API_TOKEN (F3)
pnpm install
docker compose up -d --wait     # first run builds the Postgres image
pnpm db:migrate
pnpm dev                        # web, api, worker, ml
```

To see only the screens (no Docker needed): `pnpm --filter ./apps/web dev` (sample books).

### Filling the catalogue (once, with `pnpm dev` running)
```powershell
pnpm catalogue csv seed/catalog/ncert-textbooks.csv "NCERT textbooks"   # a few seconds
pnpm catalogue seed 5000        # about 90 Open Library pages: books in minutes, covers over ~2 hours
pnpm catalogue status           # progress of each import
pnpm catalogue failed catalog   # jobs that failed every retry (also catalog-covers, system)
pnpm catalogue reprocess        # after changing an age or language rule: re-check saved answers
```

## Addresses
| Service | Address |
|---|---|
| Web | http://localhost:3000 (design reference at `/design`) |
| API health | http://127.0.0.1:3001/api/v1/health |
| Books API | http://127.0.0.1:3001/api/v1/books?age=8 |
| Search API | http://127.0.0.1:3001/api/v1/search?q=hary%20poter |
| API description | http://127.0.0.1:3001/api/v1/openapi.json (paste into https://editor.swagger.io to browse) |
| ML health | http://127.0.0.1:8000/health (docs at `/docs`) |
| Mailpit (test inbox) | http://localhost:8025: every email the app sends locally lands here |
| Adminer | http://localhost:8080 (server `postgres`, user and database `booknearbuy`, password from `.env`) |
| Postgres / Redis | 127.0.0.1:5432 / 127.0.0.1:6379 |
| S3 (SeaweedFS) | http://127.0.0.1:8333, bucket `booknearbuy` (covers under `covers/`, raw answers under `raw/`) |

## Commands
| Command | Does |
|---|---|
| `pnpm test` | All tests (Docker must be running) |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Checks and production build |
| `pnpm format` | Prettier |
| `pnpm e2e` | Playwright + axe on every page (build the web app first); screenshots in `apps/web/e2e/screenshots/` |
| `pnpm catalogue <command>` | Start and watch catalogue imports (see above) |
| `pnpm catalogue:ncert-csv` | Rebuild the NCERT CSV from NCERT's site (one request) |
| `pnpm db:generate` | New migration after editing `packages/server/src/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:studio` | Browse the database |
| `pnpm infra:up`, `pnpm infra:down` | Start or stop containers (data is kept) |
| `docker compose down -v` | Stop and **delete all local data** |

## Verified on 2026-12-07 (R2)
- Python 12 tests (blend fairness, profile recommender, list building), server 62 (22 for age and
  safety rules), API 55 (4 for recommendations), worker 33 (3 for the rebuild job), all strict.
- Live: 183 lists rebuilt in about 2 s; the worker's first rebuild failed while the ML service was
  down, sat in the failed-jobs list, and succeeded when retried; Playwright 76 checks pass.
- Safety: no book with "Smut", "Spicy", "Steamy", "Dark romance", "Erotica" or "New adult" tags
  remains; Tom Sawyer and The Owl Service kept.

## Verified on 2026-12-07 (R1)
- Dataset: 1,215 goodbooks books matched to 1,160 of our works (250 by ISBN, 965 by title and
  author); 48,322 readers; 990k train, 113k validation, 252k test rows.
- Baselines on 3,000 readers (k = 10): home page recall 0.003 (random) to 0.194 (read counts);
  "also opened" recall up to 0.184 (co-occurrence); 0 age violations for every model.
- Python: 9 tests, ruff, mypy strict pass.

## Verified on 2026-12-07 (F5 feature 3: anonymous activity)
- Tests: worker 30 (stream to counts, raw events deleted, unknown books ignored, pairs only
  inside a visit, visit forgotten after 30 minutes, an unacknowledged event counted exactly once
  after a crash, no person columns), API 51 (5 for activity: only three fields stored, GPC
  honoured, malformed and cross-site refused, trending by age, related never across ages).
- Playwright 76 checks, including: choosing a search result sends exactly two events with only
  type, book and visit, and a browser with Global Privacy Control sends none.
- Live: the worker counted the test's events within seconds; the raw stream was empty after.

## Verified on 2026-12-07 (F5 feature 2: child profiles)
- Tests: shared 14 (reading age from year or class, form rules), server 56 (profiles with consent,
  other families blocked, limit of 8, export, cascade delete), API 46 (10 for children and data
  rights: consent required, 404 for other families, cross-site refused, export file, delete only
  with the password).
- Playwright 75 checks, including a full journey: sign up, add a child (refused without consent),
  shelves for age 8, download the data file, delete the account.

## Verified on 2026-12-07 (F5 feature 1: parent accounts)
- Tests: server 50 (accounts, sessions, links on real Postgres), API 36 (13 for accounts: sign-up,
  same answer for taken emails, adult and terms required, unconfirmed email, one-time links,
  cookie flags, rate limit, cross-site refusal, sign-out, reset signs out other devices), worker
  27, UI 58.
- Playwright 70 checks, including a full sign-up in the browser with the real email caught by
  Mailpit, confirmation link, account page, sign out and sign in again.

## Verified on 2026-12-02 (F4)
- On the real catalogue: "matilad", "hary poter", "rowling", "dahl" (age 8), "ganita prakash"
  (Hindi), a Hindi author spelled differently, and an ISBN with hyphens all find the right book,
  each in under 60 ms. A repeated search is a Redis hit.
- Tests pass: server 41 (search on real Postgres: typos, accents, Hindi, ISBN, filters, pages),
  worker 21, API 23 (search, cache hit and expiry, Redis down, OpenAPI).
- Playwright: 49 checks pass with the API (typo search, ISBN search, filters in the address) and
  47 with it unreachable (filter test skipped: it needs the real catalogue).
- Real results showed Harry Potter as "Hindi, age 14". Language and age rules fixed and the
  catalogue reprocessed: now English, 12 to 14.

## Verified on 2026-12-02 (F3)
- Tests pass: shared 9, server 25 (real Postgres), worker 20 (real Postgres and a fake Open
  Library server), API 18 (real Postgres and Redis), UI 57, web 12. Lint, type-check, build pass.
- Playwright: 47 checks pass with the API running (real books) and with it unreachable (sample
  fallback, as in CI).
- Real run: NCERT CSV 906 of 906 added. Seed: 89 pages; 2 failed after 5 tries (Open Library
  answered 500 on deep pages of ISBN-prefix searches; those queries were shortened) and show in
  the failed-jobs list.
- Looking at the first shelves found teen novels, one about self-harm, labelled 8 to 12. The
  rules were fixed (mature topics excluded, teen signs give 12 to 14) and the saved answers were
  reprocessed: 192 books removed, teen novels moved to 12 to 14. Screenshots of home, a real book
  page and an NCERT page reviewed.

## Verified on 2026-12-02 (F2)
- Unit tests (UI 57, web 12), lint, type-check and production build pass.
- Playwright: 45 checks pass: every page in light and dark, on phone and desktop, with no axe
  (WCAG 2.1 AA) violations, no sideways scroll and no console errors.

## Verified on 2026-12-01 (F1)
- All four containers healthy; extensions and `app_meta` present.
- Stopping Redis or Postgres was reported on the page (HTTP 503) and recovered without restarting apps.
- API and worker refuse to start when variables are missing or invalid.

## Known gaps
- Ages are still rule-based: City of Glass (a teen novel) shows for age 8, The Return of the King
  too. An admin tool to hide or re-age a book is needed; the editorial adult list is a stopgap.
- Offline evaluation favours famous books (goodbooks-10k readers), so it cannot show the gain for
  Hindi and NCERT books from the fairness fix.
- R1: only 1,160 of 6,558 books have reading data (goodbooks-10k is popular books); no time order in
  the data, so splits are random per reader; evaluation readers are adults reading children's
  books, a stand-in for children whose reading we never record.
- Activity: counts are per UTC day; a visit is per browser tab, so a family using two tabs counts
  as two visits; nobody has reviewed the counts for abuse (a script could inflate a book).
- Accounts: adulthood is self-declared (a DigiLocker age check is needed before rule 10 applies,
  about May 2027); no account deletion or data download yet (feature 2); no "signed-in devices"
  list; login rate limits fail open if Redis is down; emails are plain text.
- Children: shelves come from Open Library's tags, so some books land on the wrong shelf or age
  (an Elon Musk biography among "Stories", Agatha Christie among Hindi books for age 8). Needs an
  admin tool to hide or re-age books. Search does not yet default to a chosen child's age.
- Reading ages come from rules over Open Library subjects, so some will be wrong. Example: *A
  Court of Thorns and Roses* is shelved as young adult and gets 12 to 14, though it has adult
  content its subjects do not mention. Needs an admin way to hide or re-age a book (admin stage)
  and, later, ages from publishers or librarians.
- Search: duplicate records from Open Library show twice (two "Diary of a Wimpy Kid" works);
  typo matches add some noise low in the list; no search-as-you-type suggestions; Hindi titles
  cannot be found by typing them in English letters (transliteration). CI cannot test filters
  because it runs the website without the API.
- Shops, prices and distances are sample data in `apps/web/fixtures` until the N stages.
- Covers download at about one a second, so the first seed takes a couple of hours to get them all.
- CSV only; Excel files come with provider imports (N3).
- The Open Library rate limit is per worker process; more processes would need a shared limit in Redis.
- No failed-jobs screen yet: the list is in the API and `pnpm catalogue failed` (admin stages).
- Buttons that would redirect, save or upload only show a preview message.
- Login, child profiles and parental consent (DPDP Act 2023) are not designed yet (F5).
- No map yet (MapLibre comes with the provider stages).
- Logs: Fastify request logs are JSON (pino); Nest's own logs are plain text. Unify with tracing in N8.
- No production Dockerfiles (L1).
