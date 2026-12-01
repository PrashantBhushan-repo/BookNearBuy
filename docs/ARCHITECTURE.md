# BookNearBuy: architecture

A modular monolith API, separate worker processes, one Python ML service, and PostgreSQL + Redis +
S3-compatible storage. Boxes marked *(later)* are designed but not built.

## Components
```mermaid
flowchart LR
  user([Reader / shop owner]) --> web[Web: Next.js]
  web --> api[API: NestJS + Fastify]
  api --> pg[(PostgreSQL<br/>PostGIS, pgvector, pg_trgm)]
  api --> redis[(Redis<br/>cache, queues, streams)]
  worker[Workers: BullMQ] --> redis
  worker --> pg
  worker -. later .-> s3[(S3 / SeaweedFS)]
  worker -. later .-> ml[ML service: FastAPI]
  partners([Providers and open data]) -. later .-> worker
```

## Two paths
| | Fast read path | Background write path |
|---|---|---|
| Used for | Search, book pages, compare, home feed | Imports, webhooks, syncs, events, recommendation builds |
| Flow | Web → API → Redis, then PostgreSQL | Source → queue → worker → PostgreSQL → clear cache |
| May call providers or the ML service? | **Never** | Yes |
| Priority | Low latency | Reliability: retries, backoff, idempotency, failed-jobs view |

If a provider or the ML service is slow, only background work slows down.

## Code layout
- `apps/*` are processes. They never import each other.
- `packages/shared` is safe for the browser: schemas and types.
- `packages/server` is for the API and workers only: config, database, Redis.
- `services/ml` is Python and talks to the rest through PostgreSQL and Redis.
