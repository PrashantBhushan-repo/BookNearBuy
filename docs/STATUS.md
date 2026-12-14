# BookNearBuy: status

## Current stage
**N8 (hardening): built 2026-12-14**, in four features: real client addresses, salted
rate-limit keys, click limits and security headers (1); feed connections only to the address
that was checked (2); one JSON log format, request ids and OpenTelemetry traces from the website
through the API to the worker (3); a load test with p95 targets, all met (4, on
`feature/n8-load-test`). Plan and numbers in `docs/stages/N8.md`. F1 to F5, R1 to R8, N1 to N7 and feature A (book review tool) are done and
merged into `main`. Left: L1 (deployment), L2 (portfolio polish).
Shops and libraries can claim their place and list books with prices: one at a time, by
uploading a .csv or .xlsx stock file, or from their own software through signed webhooks.
Libraries, online sellers and rental services that publish a feed are read on a schedule.
Book pages compare every way to get the book: places nearest first (by distance band), then
cheapest, then online sellers and rentals, each with how fresh it is. "Directions" and "Go to
seller" send the family there through `/r/:offerId`, which counts the click as an anonymous
daily total that the place sees in its portal. With a saved PIN code or location, the home page
and each child's shelves show which books a shop or library within 5 km has today, add "On a
shelf near you" and "Borrow free nearby", and (experiment `local-boost`) lift nearby books up to
3 places (R8). Left after N8: L1 (deployment), L2 (portfolio polish).

Work happens feature by feature on `feature/...` branches, merged into `main` when complete and
CI is green.

Audience: children aged 6 to 14 (decided 2026-12-02). Every book has a reading age.

## What exists
| Part | What it does now |
|---|---|
| `apps/web` | Parent sign-up, sign-in, email confirmation, password reset, account page and privacy notice. **Book review** at `/admin/review` for editors: a queue of books to check (teen-only and rule-guessed ages first), approve, change the reading age, hide with a reason, show again, find by title. Children's profiles (add with consent, edit, delete), "Books for <name>" shelves limited to the child's age, data download and account deletion. Anonymous view and search-click counts (none with Global Privacy Control), "Most opened this week", **"Readers who liked this also read"** (R4: our own anonymous "opened together" counts first, then books the same public goodbooks-10k readers also read) and **"More like this"** (R3, books about similar things, in any language). The **home page is the feed** (R6): a signed-in parent sees "Books for <child>" with tabs to switch child or browse an age; visitors pick an age (links, nothing saved), with popular, most opened, four interests, Hindi and that age's NCERT class; "Lists updated N min ago". Book pages and **search** (typos forgiven, filters for age, kind, language, class, pages of results) read the **real catalogue** through the API, with sample books if the API is down. **Places near you** (N1): `/places` lists real libraries, bookshops and stalls from OpenStreetMap within 10 km of a PIN code or the rounded device location, nearest first, with tabs by kind; `/places/:slug` shows address, hours, phone, website, directions and where to correct it. The location chip looks PIN codes up for real. **Shop and library portal** (N2) at `/provider`: find your place and claim it (or describe a new one); after an editor approves at `/admin/claims`, add books by ISBN, change price and stock, remove, and confirm everything is still correct; **upload a stock file** (.csv or .xlsx, N3) and see what was added, updated, looked up or refused, row by row; **connect the shop's own software** (N4): a webhook address and signing secret, a new secret on demand, and the latest messages with what each did. **Partner feeds** (N5) at `/admin/syncs` for editors: libraries, online sellers and rental services read on a schedule, with the last result, run now, pause and resume, and a form to add a feed (to a place in the directory, or as a new online seller or rental service). Online sellers have a place page without a map. **Where to get it** (N6) on each book page: real offers for the chosen edition, places in distance bands from the family's PIN code or rounded point (in the address, from the location chip), cheapest first inside a band, then "Online, delivered to you"; "Nearest" and "Cheapest to own" from fresh offers only; offers that may have changed are marked and ranked last. **Going there** (N7): "Directions" (OpenStreetMap, destination only) and "Go to seller" (the book's page on the seller's own site, else its website, else our place page) open in a new tab through `/r/:offerId`; `/offer-gone` explains an offer that went off the shelf. The portal shows "Sent your way, last 30 days" and takes a link to the book on the shop's site. Sample offers (and their preview buttons) remain only on the sample books shown when the API is down. Covers come from our own storage through `/covers/*`. `/status` shows API, DB and Redis health |
| `apps/api` | NestJS + Fastify. Recommendations from Redis: `GET /recommendations/popular?age=`, `GET /recommendations/children/:id` (own child only, shelves from the declared profile). Anonymous activity: `POST /activity` (to a Redis stream), `GET /trending`, `GET /books/:slug/related`. `GET /books/:slug/similar` ("more like this", precomputed, overlapping ages, hidden books left out). Children: `/children` (list, add with consent, change, delete; own family only). Data rights: `/account/export`, `/account/delete`. Accounts: `/auth/signup`, `verify-email`, `resend-verification`, `login`, `logout`, `me`, `forgot-password`, `reset-password` (session cookie, rate limits, same-site check). Portal (session; only places you manage): `GET /portal`, `GET /portal/places?q=&pincode=`, `POST /portal/claims`, `GET/POST /portal/places/:id/offers`, `PATCH/DELETE /portal/places/:id/offers/:offerId`, `POST /portal/places/:id/offers/confirm`. Claims (editors): `GET /admin/claims?status=`, `POST /admin/claims/:id`. Places: `GET /providers/near?lat=&lng=&radius=&kind=&limit=`, `GET /providers/:slug`, `GET /locations/pincode/:pincode` (no-store; the point is never logged). Compare (N6): `GET /editions/:isbn/offers?lat=&lng=` (live offers cached in Redis for 60 s per edition, ranked per request; no point is cached or logged). Redirect (N7): `GET /r/:offerId?to=directions|website` (302, `Referrer-Policy: no-referrer`, `no-store`; counts only a real click from our own page, never under Global Privacy Control), `GET /portal/places/:id/visits`. Public: `GET /api/v1/health`, `/search` (cached in Redis for 2 minutes), `/books` (filters: age, kind, language, schoolClass, hasCover), `/books/:slug`, `/editions/:isbn`, `/covers/:editionId/:size.webp`, and `/openapi.json` (OpenAPI 3.1 description of the public routes). Book review (an editor's session or the admin token): `GET /admin/review/books?view=queue|reviewed|hidden&q=`, `GET/POST /admin/review/books/:id` (approve, set-age, hide, unhide; audit trail; queues one recommendation rebuild). Partner feeds (an editor's session or the admin token): `GET/POST /admin/syncs`, `PATCH /admin/syncs/:id` (pause or resume), `POST /admin/syncs/:id/run`. Admin (bearer `ADMIN_API_TOKEN`): `PUT /admin/editors` (make an account an editor or take it back), start a seed, CSV import, ISBN lookups, reprocess; list imports; failed jobs per queue, retry one |
| `apps/worker` | NestJS (no HTTP) + BullMQ. Queue `catalog`: seed pages, CSV imports, ISBN lookups, reprocessing (Open Library at about one request a second), places and PIN code imports (N1). Queue `catalog-covers`: copies each cover once into 3 WebP sizes plus a blurhash. Queue `notify`: sends account emails over SMTP. Queue `activity`: every 10 s turns raw events into anonymous counts and deletes them; nightly prune. Queue `recommendations`: asks the ML service to rebuild the lists at start-up and every hour, and to refresh book embeddings and "more like this" lists at start-up and every `CONTENT_REFRESH_HOURS` (24). Queue `webhooks` (N4): saves each signed partner message. Queue `sync` (N5): every minute claims the partner feeds that are due and reads each one (guarded fetch, ETag, pages), saving offers with source `sync`. Heartbeat on `system` |
| `services/ml` | FastAPI: `GET /health`, `POST /feeds/rebuild` (recomputes every recommendation list into Redis, about 4 s; called by the worker hourly and about 10 s after a parent saves a child). Since R5 it also writes one **"Picked for <name>"** list per distinct declared profile (age, languages, interests), under `rec:<build>:profile:<hash of the profile>`, never a child id: candidates from R2, R3 and R4, ranked by a LightGBM LambdaRank model (`models/r5-ranker.txt`), the child's languages first, then a variety re-rank (MMR). `POST /content/refresh` (R3: embeds new or changed books with multilingual-e5-small into pgvector and rewrites "more like this"; first run about 3.5 min for 6,546 books, then about 6 s); since R4 the same call also rewrites "readers also read" (`work_also_read`, 46,200 rows for 1,155 books, about 12 s in all). Run it with `pnpm --filter @booknearbuy/ml dev`, which installs the optional `embed` group (PyTorch CPU). `pnpm --filter @booknearbuy/ml eval:r3` writes `reports/r3-content.md`; `eval:r4` (installs the optional `eval` group with `implicit`, about 3 hours for the ALS grid) writes `reports/r4-collaborative.md`; `eval:r5` (about 15 min) retrains the ranker and writes `models/r5-params.json`, `models/r5-ranker.txt` and `reports/r5-hybrid.md`. Offline work: `pnpm ml:data` builds the R1 dataset (our catalogue + goodbooks-10k), `pnpm ml:eval` scores recommenders and writes `services/ml/reports/r1-baselines.md`; `uv run python -m app.eval.tune_r2` tunes R2 and writes `services/ml/models/r2-params.json` and `reports/r2-popularity.md` |
| `packages/shared` | Zod schemas and types used by web, API and worker: catalogue contracts, ISBN and language helpers, job definitions |
| `packages/server` | Env validation, database and migrations, Redis, object storage (S3 API), health checks, queue defaults, test containers, and the catalogue: reading-age rules, the single write path `upsertBook`, read queries, search, seed plan |
| `packages/ui` | Design system: tokens, fonts, light and dark themes, components. Rules in `docs/DESIGN.md` |
| `services/mock-partners` | `pnpm mock:bookstore` sends signed webhooks to a shop (N4); `pnpm mock:partners` serves a library catalogue, an online seller and a rental service on port 4010 (N5) |
| Database | PostgreSQL 16 with PostGIS, pgvector, pg_trgm, unaccent. Tables `works`, `editions`, `authors`, `work_authors`, `covers`, `import_runs`, `accounts`, `sessions`, `email_tokens`, `child_profiles`, `consents`, `book_daily_stats`, `book_pairs`, `book_reviews` (audit trail), `providers` (places, PostGIS point with a GiST index), `pincodes`, `offers` (one per place, edition and type; price in paise; `source`, `source_updated_at`, `last_verified_at`), `provider_members`, `provider_claims`, `webhook_endpoints`, `webhook_deliveries`, `provider_syncs` (partner feeds, N5), `work_embeddings` (pgvector, 384 numbers per book), `work_similar` (40 closest books each), `app_meta`. The database refuses reading ages outside 6 to 14. Hidden books (`works.hidden_at`) stay in the table but leave every public read; an editor's age (`age_source = 'editor'`) survives every import. Search columns on `works` (full-text document and trigram text), kept up to date by PostgreSQL |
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

### Filling the places directory (N1, once)
Download the Geofabrik India extract (https://download.geofabrik.de/asia/india-latest.osm.pbf,
about 1.7 GB) into `data/raw/osm/` and GeoNames `IN.zip`
(https://download.geonames.org/export/zip/IN.zip) into `data/raw/geonames/`, then:
```powershell
pnpm places:prepare             # about 25 s; writes data/processed/places/
pnpm catalogue places           # imports PIN codes, then places, through the worker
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
| Places near you | http://localhost:3000/places?pin=440012 |
| Shop portal | http://localhost:3000/provider; editors approve at http://localhost:3000/admin/claims |
| Partner feeds | http://localhost:3000/admin/syncs (editors); mock feeds at http://127.0.0.1:4010 |
| Shelf experiments | http://localhost:3000/admin/experiments (editors) |
| API metrics | http://127.0.0.1:3001/api/v1/metrics; ML: http://127.0.0.1:8000/metrics/ |
| Prometheus | http://localhost:9095 (alerts at `/alerts`), with `--profile monitoring` |
| Grafana | http://localhost:3005, dashboard "BookNearBuy service" (no sign-in locally) |
| Jaeger (traces) | http://localhost:16686, with `--profile monitoring` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` in `.env` |
| S3 (SeaweedFS) | http://127.0.0.1:8333, bucket `booknearbuy` (covers under `covers/`, raw answers under `raw/`) |

## Commands
| Command | Does |
|---|---|
| `pnpm test` | All tests, one package at a time (Docker must be running; running them all at once starts ~30 test containers and overloads a laptop) |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Checks and production build |
| `pnpm format` | Prettier |
| `pnpm e2e` | Playwright + axe on every page (build the web app first); screenshots in `apps/web/e2e/screenshots/` |
| `pnpm load-test` | p50/p95/p99 for search, book details, compare, redirect and the book page against the running API (3001) and built website (3100); `--only <name>`, `--duration`, `--connections` |
| `pnpm catalogue <command>` | Start and watch catalogue imports (see above) |
| `pnpm mock:partners` | Fake library, online seller and rental feeds on port 4010 (see `services/mock-partners/README.md`) |
| `pnpm catalogue:ncert-csv` | Rebuild the NCERT CSV from NCERT's site (one request) |
| `pnpm db:generate` | New migration after editing `packages/server/src/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:studio` | Browse the database |
| `pnpm infra:up`, `pnpm infra:down` | Start or stop containers (data is kept) |
| `docker compose --profile monitoring up -d` | Also start Prometheus, Grafana and Jaeger |
| `docker compose down -v` | Stop and **delete all local data** |

## Verified on 2026-12-14 (N8 feature 4)
- Load test, 20 connections, 20 s per path, production builds: every p95 target met, zero
  errors (table in `docs/stages/N8.md`). Search p95 12 ms cached, 92 ms uncached; book details
  36 ms; compare 8 ms; redirect 19 ms; book page through the website 343 ms.
- Book details now take one round trip: p95 at 50 connections 112 → 92 ms; same answers.
- Tests: server 104/104, API catalogue, review and search 31/31 after the query change.
- Known gap: 25 local offers on 9 editions, so compare mostly measures empty answers.

## Verified on 2026-12-14 (N8 feature 3)
- New tests: shared 4 (paths, URLs, span attributes and names cleaned; request ids), server 5
  (JSON lines with trace ids inside a span; Nest's calls as the same JSON; a span exported
  without address, browser, query or PIN code; a BullMQ job continues the trace that queued it,
  with a real Redis; tracing settings), API 1 (request id kept, made, or replaced).
- Live with Jaeger: a book page is one trace across website and API; an admin upload is one
  trace across API and worker; the trace id joins the API's and the worker's log lines; no
  query string, PIN code or address in any exported span.
- Logs are JSON in every process now. To read them as text locally, pipe through
  `pnpm dlx pino-pretty`.

## Verified on 2026-12-14 (N8 feature 2)
- New tests: worker 2 (a name unknown to real DNS reaches the test server only through our
  lookup, asked once per connection; a private answer at connection time is refused and not
  retried; a name that cannot be found is retried). Worker tests and sync runner pass.

## Verified on 2026-12-14 (N8 feature 1)
- New tests: server 1 (`TRUSTED_PROXIES` default, ranges, bad value refused), API 6 (salted
  keys: same all day and in every process, new tomorrow, salt kept two days, works without
  Redis; redirect: one count per address and offer, X-Forwarded-For ignored from other senders,
  no address readable in Redis, hourly limit still redirects; API security headers), e2e 2
  (nonce CSP and headers on phone and desktop; an injected `onerror` handler is blocked).
  `pnpm test` passes in all 9 packages; e2e 97 pass, 6 skipped (one desktop run had a timing
  failure in the editor test that passed alone and in the next full run); lint, type-check,
  format clean.
- Live through the built website (port 3100) and API: three clicks on Crossword counted once;
  experiment clicks through the website answered 204 (404 before); every header present.
- Found by a test: a slow first Redis call made a process keep its own address salt all day,
  splitting limits per process; a failed call is now retried after 30 s.
## Verified on 2026-12-14 (R8)
- Tests: shared 42 (boost, notes, location parameters), API `nearby-feed` 6 (Testcontainers: a
  library 1 km away, a shop 30 km away, a stale and a sold-out offer; the lift in both variants),
  Python `test_r8` (trips count 3 views and halve every 14 days), browser 81 passed and 23
  skipped without an API, as in CI. On their own: server 98/98, worker 74/74, ML 39/39, R8 API
  tests 6/6. One full API run gave 122/123: an R8 note check missed, most likely the nearby
  lookup failing quietly under load (pages are then drawn without notes, by design); it passed
  alone. Running all packages at once overloads Docker on this laptop (6.7 GB) while another
  session also runs tests, so CI is the judge of the combined run.
- Real local data (6,546 books, 6,819 places, 25 offers): near Sitabuldi, Crossword's two fresh
  CSV offers appear ("Rent for ₹30 · 1.2 km", "₹120 used · 1.2 km") and its three webhook offers,
  58 hours old against a 48-hour limit, do not; near a Kerala library 4 books show on both nearby
  shelves and on "Popular". Without a point the response is unchanged.
- Home feed, 200 sequential requests on this laptop: no point p50 15.6 ms, p95 20.7 ms; with a
  point p50 23 ms, p95 28 ms. The nearby query itself: 7 to 10 ms.
- Found while testing: the local Redis container had lost its port forward (API "redis: down",
  every page waiting 300 ms for the fallback). Recreating the container fixed it; data kept.

## Verified on 2026-12-12 (N7)
- New tests: shared 10 (same-site check incl. look-alike hosts, destination fallbacks, directions
  with destination only, link field takes http(s) only and an empty cell as none), server 5
  (link through every write and read; one-offer lookup and "live"; Redis day totals copied
  twice without double counting, never downward; deleted places dropped, bad fields skipped;
  pruning), worker 2 (stock file `link` column and its error; flush job), API 6 (which requests
  count; directions, offer page, website and place page destinations; no referrer, no cookie;
  nothing counted under GPC, for a prefetch or without Sec-Fetch; `/offer-gone` for sold-out,
  hidden and unknown offers; metric labels hold no place), portal 1 (link saved and cleared,
  `javascript:` refused, visits report, 404 for a stranger), e2e 4 (`/offer-gone` light and
  dark, phone and desktop, axe). `pnpm test` passes in all 9 packages; e2e 96 pass; lint,
  type-check, format clean.
- Live through the website's proxy: Paper Kite new → `https://paperkite.example/books/9780141365466`
  (from its feed), Crossword → OpenStreetMap directions, unknown id → `/offer-gone`; all 302
  with `no-referrer` and `no-store`. A click in Chrome counted once (Chrome's Sec-Fetch headers
  pass through Next's rewrite); the same request with `Sec-GPC: 1` redirected and was not
  counted. The OpenStreetMap tab saw an empty `document.referrer` and no `window.opener`.

## Verified on 2026-12-12 (N6)
- New tests: shared 7 (distance, bands before price, stale after fresh and never "nearest" or
  "cheapest", online list apart, 50 km limit, no point, unlocated places last, 15 places at
  most, query rounding), server 2 (only in-stock, recent offers at visible places; unknown ISBN
  and hidden book), API 3 (ranked answer with `no-store`; cache per edition holds no point and
  two points get their own distances; without a point; 400 for half a point, a point abroad or
  a bad ISBN; 404 unknown), browser 1 (a saved PIN code reaches a book page; skips without the
  API). All suites pass with `pnpm test`; lint, type-check, format clean.
- Live: Matilda from 440012 shows Crossword 2.3 km in "2 to 5 km", then Shelf Swap Rentals,
  Paper Kite used ₹135 ("Cheapest to own") and new ₹299; the Kerala library is left out (over
  50 km). Phone width: no sideways scroll.

## Verified on 2026-12-12 (N5)
- New tests: server 6 (a feed on a place by slug, or a new online seller with no location;
  unknown place and the same address twice refused; two schedulers claim each feed once;
  pause and run now; ETag kept only from a good read; a good read freshens an online seller but
  not an OpenStreetMap library), worker 13 (fetch: 304 with the ETag, private addresses incl.
  IPv6-mapped, redirects, 4xx versus retryable 5xx and 429, size limit, bad JSON; runner: two
  pages of library holdings, 304 confirms, unlisted synced offers marked out while a portal offer
  is untouched, one bad item blocks the marking, 404 recorded and 503 thrown for a retry), API 3
  (editors only, create with validation 400/404/409, pause and run now). All suites pass with
  `pnpm test`; lint, type-check, format clean.
- Live against `pnpm mock:partners`: library holdings 8 added, online seller 11, rentals 5, all
  source `sync`; run now gave 304 "Unchanged; offers confirmed" for each. `/admin/syncs`: pause
  and resume work, no sideways scroll on a phone. The online seller's place page loads with no map.

## Verified on 2026-12-12 (N4)
- New tests: server 7 (secrets per endpoint and version; signatures accepted, also among
  several; changed body, timestamp or secret refused; 5-minute window both ways; older message
  leaves newer offer alone; one endpoint per place and rotation; one delivery per event id),
  API 5 (address and secret for managers only; accepted, queued, repeat answered as duplicate;
  unsigned, wrong, replayed, swapped-body and unknown-address refused; validation after the
  signature; a new secret refuses the old), worker 3 (source `webhook` dated by the partner,
  later entry wins, unknown ISBN looked up, bad ISBN reported; late message counted as older;
  a job run twice saves once). All suites pass (333 tests); lint, type-check, format clean.
- Live: `pnpm mock:bookstore` against the demo shop through the website's proxy: 202, 200
  duplicate, 202 with "1 older than what we had", 401. Phone width: no sideways scroll.

## Verified on 2026-12-12 (N3)
- New tests: worker 16 (parser: loose headers, rupee formats, ISBN-10 and Excel numbers, the
  `9.78E+12` trap, semicolon files with a byte order mark, row numbers and fixes, repeated
  ISBNs, missing columns, a real .xlsx; importer against Postgres: source `csv`, one lookup per
  unknown ISBN, unchanged price keeps its date, a finished lookup reported, full stock list held
  back by a bad row and applied after a clean one, an unreadable file recorded as failed),
  API 1 (membership, wrong type 415, not a workbook 415, stored and queued, listed).
  All suites pass; lint, type-check, format clean.
- Live walk (Playwright): the template on the demo shop gave 2 added, 2 updated; a messy file
  as a full stock list gave 2 updated, 2 refused with row numbers, nothing marked out of stock.
  Phone width: no sideways scroll.

## Verified on 2026-12-11 (N2)
- New tests: server 5 (upsert once per place, edition and type with honest dates; database
  rules for rentals, used copies and prices; only the place's own offers change; claims for
  existing and new places), API 6 (sign-in and membership, same-site check, editors only,
  save by ISBN then change, confirm, delete; validation; one lookup per unknown ISBN; data
  download), browser 1 (portal for a new account; claims page closed to non-editors). All
  suites pass; lint, type-check, format clean; 90 browser checks pass.
- Live walk (Playwright): claim "Crossword" near 440012, approve, add Matilda by ISBN (looked
  up from Open Library on the first save, listed on the second), add a used Took at ₹120.
  Phone width: no sideways scroll.

## Verified on 2026-12-11 (N1)
- New tests: server 7 (upsert and re-import, hiding missing places, near query order and
  counts, slugs, PIN codes, city and state from the nearest centre), API 6 (near, detail with
  distance, PIN lookup, admin uploads queue jobs, the point and PIN code never reach the request
  log), worker 4 (import, re-import, failed lines block hiding, PIN codes), Python 5 (OSM tags,
  GeoNames averaging). All suites pass; lint, type-check, format clean.
- Browser: `/places` and `/places?kind=library` pass axe (WCAG AA) with no sideways scroll at
  phone and desktop, light and dark; a place opens from the list keeping the PIN code; the
  location chip saves a PIN code (these two skip in CI, which has no API).
- Live: 6,819 places, 19,238 PIN codes; re-import 0 added, 6,819 updated. 440012 (Dhantoli):
  16 places within 10 km, nearest 1.6 km. Near query, Mumbai 10 km: p50 5.4 ms, p95 7.3 ms,
  bitmap index scan on `providers_location_idx`.

## Verified on 2026-12-11 (R7)
- API 86 tests (13 new: random variants and totals-only counts, nothing under Global Privacy
  Control, clicks with only experiment and variant, the admin report, statistics, metrics by
  route template, the metrics token), worker 36 (the daily copy is idempotent), server 66,
  shared 14, UI 59, web 12, Python 33 (the treatment list for every age; `/metrics/`).
  Lint, type-check, format clean. promtool: config valid, alert tests pass.
- Live: 50 home pages gave r2 24, r5 26; nothing tagged or counted with `Sec-GPC: 1`; a click
  counted; the report says "Too early to call" (p 0.33, split p 0.78). Feed p50 14.6 ms,
  p95 19.3 ms (100 requests). Prometheus scrapes api and ml; 8 rules healthy; Grafana shows
  10 panels; `ApiDown` fired while the API was restarted.

## Verified on 2026-12-11 (R6)
- API 73 tests (3 new: visitors' age feed with Server-Timing, a parent's child then browsing
  an age, another family's child refused), UI 59 (NavTabs), web 12, server 66, worker 35,
  shared 14, Python 31. Lint, type-check, format clean. Playwright 79 pass, 5 skipped (new:
  a visitor switches age; the home page opens on a new child).
- Live, 100 requests each (API in dev mode): whole home feed (7 shelves) p50 15 ms, p95 22 ms
  (Redis 4 ms, PostgreSQL 9 ms at p50); a single popular shelf 7 ms.

## Verified on 2026-12-11 (R5)
- Python 31 tests (9 new), API 70 (3 new: the first shelf, the profile key matches Python's, one
  rebuild queued per burst of child saves), worker 35, server 66, shared 14, web 12. Lint,
  type-check clean. Playwright 77 pass, 5 skipped.
- Offline (test split, home page, NDCG@10): R2's order 0.160, LightGBM 0.182, shipped with
  variety 0.177; author variety 0.84 to 0.90; 0 age violations.
- Live: a child profile added in the database got a 40-book list under the key the API computes;
  rebuild 3.8 s. Hindi-only profile, age 9: 31 of 40 books in Hindi (0 before the language rule).

## Verified on 2026-12-10 (R4)
- Python 22 tests (4 new: pair counts, list rules, catalogue filter, refresh into PostgreSQL),
  API 67 (1 new: our pairs first, then public lists, once each, ages kept), worker 35, server 66,
  web 12. Lint, type-check clean. Playwright: 77 pass, 5 skipped (the 3 email checks need the
  worker running).
- Live: `POST /content/refresh` wrote 46,200 also-read rows for 1,155 books in 11.9 s. The Very
  Hungry Caterpillar: Green Eggs and Ham, The Cat in the Hat, Are You My Mother?, Corduroy...
  Matilda (8 to 12): Harry Potter, The Hunger Games, Charlotte's Web, James and the Giant Peach...
- Offline (test split, related NDCG@10): co-occurrence 0.138, shipped capped version 0.123
  (author variety 0.58 to 0.78), best ALS 0.098, R3 content 0.035, popularity 0.115.

## Verified on 2026-12-07 (R3)
- Python 18 tests (6 new, one against PostgreSQL with our migrations via testcontainers), API 66
  (1 new: similar books keep ages and hide hidden books), worker 35 (2 new). Lint, type-check clean.
- Live: all 6,546 books embedded in 213 s; a second run embedded 0 in 6.6 s; 227,280 similar rows.
  The worker's refresh job ran at start-up. The Jungle Book: The Second Jungle Book, a Hindi jungle
  story, The hungry little monkey. Playwright 77 checks pass.
- Found and fixed: 13 books with no edition on record gave "not found" on their page.

## Verified on 2026-12-07 (feature A: book review)
- Server 66 tests (2 new: flags; reprocessing never deletes a reviewed book), API 75 (10 new for
  review: who may enter, cross-site refusal, hide everywhere and through imports, editor ages kept,
  age checks, one rebuild for several reviews, unhide), worker 33. Lint and type-check clean.
- Playwright 77 checks pass, including an editor journey (a parent is refused, then made an
  editor with the admin token; the hide dialog needs a reason; axe finds nothing).
- Live: the queue lists all 6,546 books, teen-only rule-guessed ones first (Shatter Me, The
  Lightning Thief, Twilight...).

## Making someone an editor
```
curl -X PUT http://127.0.0.1:3001/api/v1/admin/editors   -H "Authorization: Bearer $ADMIN_API_TOKEN" -H "content-type: application/json"   -d '{"email":"you@example.com","isAdmin":true}'
```
Then sign in and open http://localhost:3000/admin/review (also linked from the account page).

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
- N8 feature 1: limits key on the address the website saw, so a school or family behind one
  shared address (common on Indian mobile networks, which share addresses widely) shares one
  limit; the limits are set high for that reason. The CSP allows inline styles (Radix and Motion
  set style attributes). Every page is now rendered per request, because a nonce cannot be baked
  into a page at build time. In production `TRUSTED_PROXIES` must list the website's and any
  load balancer's private addresses, or every visitor again shares one address.
- N7: clicks are counted, not visits or purchases: we cannot know whether the family went in or
  bought the book. Counting relies on browsers' Sec-Fetch headers, so a script that fakes them
  could inflate a place's numbers from many addresses (since N8, one address counts each offer
  once an hour and at most 30 clicks an hour). Old browsers without
  Sec-Fetch (before Safari 16.4) are not counted. The portal's numbers are up to 5 minutes
  behind (the worker copies Redis every 5 minutes) and kept 400 days. A shop's link is used only
  on its own site, so a shop without a website on file always sends families to directions or
  our place page. No affiliate tags. "Directions" uses OpenStreetMap; families who prefer
  Google Maps must copy the address. The portal form takes the link when adding a book, not yet
  when editing a row (use add again, or a stock file).
- N6: online offers have no delivery cost in our data, so "what you pay" online is the price.
  A price change can take up to 60 s to show (cache). The header's location chip shows the
  browser's saved point, which can differ from a `?pin=` in a shared link. Shelves and search
  rows still show sample availability lines ("Borrow free · 1.4 km") for sample books only;
  real availability on shelves is R8. A physical place without a location is listed with the
  online offers.
- N5: (DNS rebinding was closed in N8: the address is checked inside the connection.) Only the
  first page's ETag is
  used, so a paged feed is re-read in full when anything changes. A large seller feed of books
  new to us queues many Open Library lookups (one a second); those offers are saved on the next
  run after the lookup. No history of past runs (only the last), and no email when a feed keeps
  failing (it shows on the page and in failed jobs). "Updated" counts only real changes. Feeds
  must be JSON in our two formats: no CSV over HTTP, ONIX or authentication yet.
- N4: one address per place (a chain with many branches needs one per branch); only
  `offers.updated` (no "remove" event: send `inStock: false`). Books new to us must be sent
  again after the lookup. Delivery records are kept with no clean-up yet. No per-partner rate
  limit beyond Fastify's body limit. Locally the address shows `APP_URL` (port 3000) even when
  the site runs on another port.
- N3: rows for books new to us must be uploaded again after the lookup (a minute or two); they
  are not saved automatically. Uploaded files stay in storage with no clean-up yet. Only the
  first sheet of a workbook is read, and old `.xls` files are refused. No email when an import
  finishes (the portal shows it).
- N2: claims are checked by a person by phone, and there is
  no email to the person when a claim is decided (they see it on `/provider`). One account can
  run a place, but there is no way yet to invite staff. Offers for books an editor has hidden
  stay in the table; families no longer see them (N6). The sign-up page still speaks to parents.
- N1: **no map yet** (the tool to cut self-hosted tiles was not installed; owner to decide).
  OpenStreetMap coverage is volunteer-made: many "libraries" are college or institute libraries
  and many bookshops near hospitals sell medical books, not children's books; small shops and
  stalls are mostly missing (1 stall in India). Distances are straight lines, and from a PIN
  code they start at an estimated centre. Most places have no area (only city), hours or phone.
  Corrections reach us only when someone re-runs `pnpm catalogue places` (no schedule yet).
  The ODbL asks us to offer the places table when used publicly: no download endpoint yet.
  The home page shelf still says "Near Sitabuldi, Nagpur" for its sample shops.
- R7: variants are chosen per page, so one family can see both and effects that build up over
  visits cannot be measured; that is the price of keeping no identifier. A real result needs
  about 3,800 impressions per variant at a 10% click rate, so local numbers will always say
  "too early". The two popular lists share most books (10 of the first 12 at age 8), so a
  difference, if any, will be small. Alerts show in Prometheus but are not sent anywhere
  (no Alertmanager). Earlier days in the report come from the worker's 5-minute copy.
- Ages are still rule-based until an editor checks them: City of Glass (a teen novel) shows for
  age 8. The review tool now exists, but the 6,546 books have not been reviewed yet; the queue
  puts the riskiest first. The editorial adult list stays as a safety net.
- Review tool: editors are granted only by the admin token (no invite flow); changing an age
  reaches the recommendation lists after the next rebuild (about 30 s), while hiding is
  immediate; the queue cannot yet be sorted by mature tags in SQL (they are flags on each card).
- R3: book text is only title, authors and tags (no descriptions yet), so similar lists for
  thinly tagged books are weak; rule-guessed ages still apply (Esio Trot shows as 12 to 14).
  Interest shelves by meaning were measured and not shipped (wrong books on shelves; see
  `services/ml/reports/r3-content.md`). Offline, content similarity cannot be shown to help: the
  test readers are adults reading famous books.
- R6: under load in dev mode a Redis read can pass its 300 ms limit; the page then shows the
  catalogue's own order and says so (once in a whole e2e run). Rule-guessed ages still put adult
  books on children's shelves (Storm Front for age 9, The Eye of the World for age 8): the
  review queue is the fix. In the full API test run, health.test.ts stops Redis while BullMQ
  connections close, which prints an ioredis ECONNRESET to stderr (tests pass; clean alone).
- R5: the ranker learned from adult goodbooks readers, so it leans on how often a book is read
  (41% of its gain). Declared languages are a rule on top; ticked interests are not boosted in
  "Picked for" (every boost tried cost 12% or more offline) and keep their own shelves.
  Books with no recorded language (96) can rank high for any child (Born at Midnight, a teen
  novel with a rule-guessed age, near the top of a Hindi list). Bilingual children get mostly
  English in "Picked for"; their language has its own shelf.
- R4: "readers also read" covers only the 1,155 books found in goodbooks-10k; the others show
  only our own pairs (few so far) and "More like this". Lists lean towards very popular books
  (Harry Potter, The Hunger Games). "Ages overlap" lets a 12-to-14 book follow an 8-to-12 one.
  If the catalogue is rebuilt with new ids, `pnpm ml:data` must run again before the lists come
  back (old ids are skipped, not mismatched).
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
- Sample shops and prices in `apps/web/fixtures` are used only for the sample books shown when the API is down.
- Covers download at about one a second, so the first seed takes a couple of hours to get them all.
- Catalogue imports (admin) take CSV only; Excel is read for shop stock files (N3).
- The Open Library rate limit is per worker process; more processes would need a shared limit in Redis.
- No failed-jobs screen yet: the list is in the API and `pnpm catalogue failed` (admin stages).
- On sample books (shown when the API is down), buttons only show a preview message.
- Login, child profiles and parental consent (DPDP Act 2023) are not designed yet (F5).
- No map yet (MapLibre comes with the provider stages).
- Logs: Fastify request logs are JSON (pino); Nest's own logs are plain text. Unify with tracing in N8.
- No production Dockerfiles (L1).
