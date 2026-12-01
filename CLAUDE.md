# BookNearBuy: project context for Claude Code

> Extra background (tech-stack rationale, build phases, decisions log) lives in `docs/CONTEXT.md`.
> Read it, `docs/STATUS.md` and `docs/LEARNINGS.md` at the start of every session.

## What we are building
BookNearBuy helps children in India aged **6 to 14** (school classes 1 to 9) find a book and get
it the nearest, cheapest way. Every book in the catalogue, the seed data and the UI copy is a
children's book for that age range: story books, school textbooks and guides, reference and
activity books, in English, Hindi and regional languages. Parents and teachers usually search on a
child's behalf, so write for them as well as for the child.
1. **Recommendations (Part 1):** the home page shows books chosen for this child from their
   searches, book views, clicks, saves, onboarding interests (age or class, school board,
   reading level, language, genres, Olympiads and similar school exams)
   and what is popular and available near them.
2. **Near Buy (Part 2):** the user searches by title, author, ISBN or edition, opens a book,
   and sees every provider that has it: libraries (borrow), bookstores (new), book stalls (used),
   online new and used sellers, and rental services. Results are ranked nearest first, then
   cheapest. The user picks one and is redirected to the provider (or shown directions for a
   physical shop).

BookNearBuy is NOT a store. It never takes payment, manages orders or delivers books.
It discovers, compares and redirects.

### Rules that come from the age range
- Every book has a reading age (`ageFrom`, `ageTo` within 6 to 14). Search, shelves and
  recommendations never show a book outside the child's age range.
- Children's personal data is protected by India's DPDP Act 2023: accounts belong to a parent or
  guardian (verifiable consent), with child profiles under them; no behavioural tracking or
  targeted advertising aimed at children. Design auth (F5) and events/recommendations (R stages)
  around this; confirm the details of the Act and its rules before building them.

## Owner and goal
Built by Prashant (B.Tech CSE, NIT Nagpur) as a learning project and a production-grade portfolio
project. Explain decisions in `docs/LEARNINGS.md` so the owner understands every part.
Prefer clear, well-structured code over clever code.

## Architecture rules (do not break these)
- **Modular monolith** API plus **separate worker processes** plus one **Python ML service**.
  No other microservices.
- **Search never calls providers live.** The search path reads only PostgreSQL and Redis.
  Provider data comes in the background through ingestion (dashboard, CSV/Excel, webhook,
  scheduled API or feed pull).
- **Recommendations are precomputed** into Redis by the ML service and workers, and served in
  milliseconds. Never train or embed inside a user request.
- All background work goes through **BullMQ queues**. Every queue has retries with backoff
  and a failed-jobs (dead-letter) view.
- **No scraping** of sites whose terms forbid it. External data comes from free public APIs,
  open/licensed datasets and dumps, CSV/Excel, partner feeds, manual dashboard entry, our own mock
  partner services, and crawling only where robots.txt and terms allow. Use every free source
  possible in any stage; see `docs/CONTEXT.md` ("Standing policy" and "Book metadata and cover images").
  Never hotlink covers or call outside sites at view time.
- Every offer stores `source`, `source_updated_at` and `last_verified_at`. The UI always shows
  how fresh a price is. Never claim stock that is stale.

## Tech stack
| Area | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo |
| Web | Next.js (App Router), React, TypeScript (strict), Tailwind CSS, Radix primitives, Motion |
| Maps | MapLibre GL JS with a custom style (no default-looking maps) |
| API | NestJS with the Fastify adapter, TypeScript, Zod for validation, OpenAPI docs |
| Workers | Node.js + BullMQ, same codebase as the API, separate entry point |
| ML service | Python 3.12, FastAPI, sentence-transformers, implicit (ALS), LightGBM, pandas, numpy |
| Database | PostgreSQL 16 with PostGIS, pgvector, pg_trgm |
| ORM | Drizzle ORM + raw SQL for PostGIS and pgvector queries |
| Cache / queues | Redis 7 (cache, BullMQ, Redis Streams for activity events) |
| Files | S3 API; SeaweedFS locally |
| Local infra | Docker Compose |
| Tests | Vitest, Testcontainers, Playwright, pytest |
| Observability | pino structured logs, OpenTelemetry, Prometheus + Grafana (local) |

## Repository layout
apps/web            Next.js user site + provider portal + admin
apps/api            NestJS API (modules: auth, catalog, search, providers, offers, ranking,
                    redirect, webhooks, events, recommendations, admin)
apps/worker         BullMQ workers (import, webhook, sync, price-refresh, catalog, notify, events)
services/ml         Python FastAPI service (embeddings, CF training, ranking, feed builder)
services/mock-partners  Fake library API, fake bookstore webhook sender, fake affiliate API
packages/shared     Shared TypeScript types, Zod schemas, API contracts
packages/ui         Design system components
packages/server     Server-only code shared by api and worker: env config, Drizzle + migrations,
                    Redis, queue defaults, test containers
infra/              docker-compose, SQL init, Grafana dashboards
docs/               STATUS.md, LEARNINGS.md, ARCHITECTURE.md, API.md, DESIGN.md, CONTEXT.md, ADRs

## Coding conventions
- TypeScript strict, no `any`. Validate every external input with Zod.
- ES modules: relative imports end in `.js` (except in `apps/web`).
- NestJS: inject with explicit `@Inject(...)` / `@InjectQueue(...)`.
- Parameterised SQL only. Migrations for every schema change.
- Every module has unit tests; every API route has at least one integration test.
- Small commits per logical step. Keep functions short and named for what they do.
- Config through environment variables, documented in `.env.example`. Never commit secrets.

## UI and design rules (very important)
The UI must look designed by a person with taste, not generated. Read `docs/DESIGN.md`
(created in stage F2) before touching any UI.
Never use: purple or blue-to-pink gradients, glassmorphism, emoji as icons, generic hero copy
("Discover your next great read"), identical card grids everywhere, rounded-2xl plus big soft
shadows on everything, stock illustrations, lorem ipsum, centred-everything layouts.
Write real, specific microcopy. Use real book covers and real data from the seed set.

## Working rules for every stage
1. Read this file, `docs/CONTEXT.md`, `docs/STATUS.md` and `docs/LEARNINGS.md` first.
2. Make a short plan and list any assumptions before writing code.
3. Build only the current stage. Do not start the next stage.
4. Run tests, lint and type-check. Fix failures.
5. Update `docs/STATUS.md` (what exists now, how to run it) and append to `docs/LEARNINGS.md`:
   the concepts used, why each decision was made, the trade-offs, and 3 questions the owner
   should be able to answer after this stage.
6. End with: files changed, how to run and test it, what to check manually, known gaps.
