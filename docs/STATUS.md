# BookNearBuy: status

## Current stage
**F1 (repo, Docker, database setup): built and verified locally on 2026-12-01.**
Still open: CI has not run on GitHub (no remote yet). Next stage: F2 (design system and app shell).

## What exists
| Part | What it does now |
|---|---|
| `apps/web` | One status page that calls the API health route and shows API, DB and Redis status |
| `apps/api` | NestJS + Fastify; `GET /api/v1/health` (200 when all ok, 503 when degraded) |
| `apps/worker` | NestJS (no HTTP) + BullMQ; processes a heartbeat job on queue `system` |
| `services/ml` | FastAPI; `GET /health` |
| `packages/shared` | Zod schemas and types used by web, API and worker |
| `packages/server` | Env validation, database client and migrations, Redis client, health checks, queue defaults, test containers |
| `packages/ui` | Empty (F2) |
| `services/mock-partners` | Placeholder (N4, N5) |
| Database | PostgreSQL 16 with PostGIS, pgvector, pg_trgm, unaccent; table `app_meta` |
| CI | `.github/workflows/ci.yml` |

## First-time setup
Needs Node 24, Docker Desktop (running), pnpm 12 (`npm i -g pnpm@12`) and uv
(`winget install astral-sh.uv`). Open a **new terminal** after installing uv so it is on PATH.

```powershell
Copy-Item .env.example .env     # skip if .env exists
pnpm install
docker compose up -d --wait     # first run builds the Postgres image
pnpm db:migrate
pnpm dev                        # web, api, worker, ml
```

## Addresses
| Service | Address |
|---|---|
| Web | http://localhost:3000 |
| API health | http://127.0.0.1:3001/api/v1/health |
| ML health | http://127.0.0.1:8000/health (docs at `/docs`) |
| Adminer | http://localhost:8080 (server `postgres`, user and database `booknearbuy`, password from `.env`) |
| Postgres / Redis | 127.0.0.1:5432 / 127.0.0.1:6379 |
| S3 (SeaweedFS) | http://127.0.0.1:8333, bucket `booknearbuy` |

## Commands
| Command | Does |
|---|---|
| `pnpm test` | All tests (Docker must be running) |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Checks and production build |
| `pnpm format` | Prettier |
| `pnpm db:generate` | New migration after editing `packages/server/src/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:studio` | Browse the database |
| `pnpm infra:up`, `pnpm infra:down` | Start or stop containers (data is kept) |
| `docker compose down -v` | Stop and **delete all local data** |

## Verified on 2026-12-01
- All four containers healthy; extensions and `app_meta` present.
- `pnpm dev`: web showed "API ok, DB ok, Redis ok"; ML health ok; heartbeat processed.
- Stopping Redis or Postgres was reported on the page (HTTP 503) and recovered without restarting apps.
- S3 upload, read and delete worked; requests without a valid key got 403.
- API and worker refuse to start when variables are missing or invalid.
- Lint, typecheck, test, build and format check passed, also on a clean copy of the project.

## Known gaps
- CI not yet run on GitHub.
- Queues have retries and keep failed jobs; there is no failed-jobs screen yet (admin stages).
- No OpenAPI docs yet (add with the first real endpoints in F3/F4).
- Logs: Fastify request logs are JSON (pino); Nest's own logs are plain text. Unify with tracing in N8.
- The apps do not use S3 yet (F3).
- No production Dockerfiles (L1).
- uv may warn about hardlinks because its cache is on C: and the project on D:. Harmless. Setting
  the user variable `UV_CACHE_DIR` to a folder on D: fixes it and saves C: space before the ML stages.
