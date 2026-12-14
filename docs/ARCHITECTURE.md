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

## Watching it run (R7)
- **Metrics.** The API serves `/api/v1/metrics` and the ML service `/metrics/` in Prometheus
  format: request timings by route template, feed store timings, list age, every queue's depth
  and failed jobs (read from Redis by the API, so the worker exposes no port), ML job times.
- **Prometheus and Grafana** run in Docker Compose under the `monitoring` profile, scrape both,
  evaluate `infra/prometheus/alerts.yml` (tested by promtool in CI) and show one dashboard.
- **Experiments.** A shelf can be in an experiment: the API picks a variant per page, counts an
  impression in a Redis hash per day, the website reports clicks with only the experiment and
  variant, and the worker copies the totals to `experiment_daily`. No identifier is involved.

## Places near you (N1)
- **Prepared offline, imported through the queue.** OpenStreetMap (Geofabrik extract) and
  GeoNames PIN codes are turned into files by `services/ml/app/places` (pyosmium), uploaded to
  `POST /admin/places` and `/admin/places/pincodes`, and written by the worker's
  `PlacesImporter` on the `catalog` queue. Nothing calls OpenStreetMap at view time.
- **One spatial table.** `providers.location` is `geography(Point, 4326)` with a GiST index.
  `GET /providers/near` filters with `ST_DWithin` (index) and orders by `ST_Distance`.
- **The visitor's point is not data we keep.** Rounded to about 100 m in the browser, kept in
  localStorage, sent per request, answered with `no-store`, left out of request logs.

```mermaid
flowchart LR
  osm[(Geofabrik .osm.pbf)] --> prep[places:prepare<br/>pyosmium]
  geo[(GeoNames IN.zip)] --> prep
  prep --> files[ndjson + tsv] --> admin[POST /admin/places] --> q[[catalog queue]]
  q --> worker[PlacesImporter] --> pg[(providers, pincodes)]
  browser([Browser: PIN or rounded point]) --> web[/places] --> api[GET /providers/near] --> pg
```

## Comparing offers (N6)
```mermaid
flowchart LR
  browser([Browser: saved PIN or rounded point]) -->|?pin= / ?near=| page[Book page, server-rendered]
  page -->|GET /editions/:isbn/offers?lat&lng| api[CompareController]
  api -->|1 live offers, no point| redis[(Redis compare:v1:isbn, 60 s)]
  redis -.miss.-> pg[(offers + providers + works)]
  api -->|2 rankOffers: fresh, band, price, freshness| api
  api --> page
```
- The search path rule holds: Redis and PostgreSQL only, never a provider.
- `rankOffers` lives in `packages/shared` and is pure, so the rule is tested without a server.
- The point is in no cache or log; answers are `private, no-store`.

## Sending families to a place (N7)
```mermaid
flowchart LR
  card([Offer card: Directions / Go to seller]) -->|/r/:offerId, new tab, noreferrer| web[Website rewrite]
  web --> api[RedirectController]
  api -->|1 one offer, still listed?| pg[(offers + providers + works)]
  api -->|2 real click? HINCRBY day total| redis[(Redis outbound:v1:day)]
  api -->|3 302, Referrer-Policy no-referrer| dest([OpenStreetMap directions / seller's page / /offer-gone])
  worker[[activity queue: flush-outbound every 5 min]] --> redis
  worker --> daily[(outbound_daily)] --> portal[/provider: Sent your way/]
```
- The destination rule (`outboundDestination` in `packages/shared`) is pure: directions with
  the destination only; else the offer's link if on the place's own site; else its website; else
  our place page. Targets never come from the request, so this is not an open redirect.
- Counted only for a person's click on our page (`Sec-Fetch-Site: same-origin`,
  `Sec-Fetch-Mode: navigate`), never under Global Privacy Control. Rows hold totals per day,
  place, edition and action: no visitor, address or time of day.

## Partner feeds on a schedule (N5)
```mermaid
flowchart LR
  editor([Editor at /admin/syncs]) --> api[SyncsController] --> pg1[(provider_syncs)]
  sched[[sync queue: sync-due every minute]] -->|claim due, skip locked| pg1
  sched -->|one run-sync per feed| run[SyncRunner]
  run -->|guarded GET, If-None-Match, pages| feed([Partner feed])
  run --> up[upsertOffers source sync] --> pg[(offers)]
  run -->|after a clean read| out[mark unlisted sync offers out of stock]
  run --> look[[enrich-isbn per unknown ISBN]]
```
- The schedule lives in `provider_syncs.next_run_at`; BullMQ only ticks once a minute.
- The fetch refuses private addresses (production), checked inside the connection's own DNS
  lookup since N8 so the checked address is the one connected to (no DNS rebinding), redirects, more than 10 MB a page and 50
  pages. Network errors and 5xx retry; other errors are recorded on the sync for a person.
- Online sellers and rental services are `providers` rows with no location.

## Partner webhooks (N4)
```mermaid
flowchart LR
  partner([Shop's software]) -->|signed POST| web[website /api/v1/webhooks/*] --> api[WebhooksController]
  api -->|1 signature + timestamp| api
  api -->|2 repeat?| redis[(Redis webhook:seen)]
  api -->|3 record once| pg1[(webhook_deliveries)]
  api -->|4 queue| q[[webhooks queue]] --> w[WebhookImporter]
  w --> up[upsertOffers source webhook, only if newer] --> pg[(offers)]
  w --> look[[enrich-isbn per unknown ISBN]]
```
- Secrets are derived from `WEBHOOK_SIGNING_KEY` (never stored); see docs/WEBHOOKS.md for the
  partner's side.
- The request path does no offer writes; it answers 202 once the delivery is recorded and queued.

## Stock files (N3)
```mermaid
flowchart LR
  shop([Shop on /provider]) --> api[POST /portal/places/:id/imports] --> s3[(storage: stock/...)]
  api --> row[(stock_imports: queued)] 
  api --> q[[catalog queue: import-stock]] --> w[StockImporter]
  w --> s3
  w --> up[upsertOffers source csv] --> pg[(offers)]
  w --> look[[enrich-isbn per unknown ISBN]]
  w --> row
```
- The parser (`apps/worker/src/offers/stock-file.ts`) is pure: bytes in, checked rows and
  problems out. The importer does the database and queue work.
- "Full stock list" marks the place's offers not confirmed since the import began as out of
  stock, only when no row failed.

## Offers and the portal (N2)
- **One write path.** Every offer reaches PostgreSQL through `upsertOffers` / `updateOffer`
  (`packages/server/src/offers`). The portal calls them directly (one small write, a person
  waiting); CSV, webhooks and syncs (N3 to N5) will call them from BullMQ workers.
- **Membership decides access.** `provider_members` links accounts to places, created only when
  an editor approves a `provider_claims` row. Portal routes check membership on every request.
- **Freshness is data.** `source_updated_at` (last real change) and `last_verified_at` (last
  confirmation) on every offer; the book page (N6) shows them and marks old ones.

## Recommendations near the family (R8)
```mermaid
flowchart LR
  browser([Browser: saved PIN or rounded point]) -->|?pin= / ?near=| page[Home or child page]
  page -->|GET /recommendations/home?lat&lng| api[RecommendationsController]
  api -->|1 lists| redis[(Redis rec:build:*)]
  api -->|2 books| pg[(works)]
  api -->|3 nearbyStock: fresh, in stock, ST_DWithin 5 km| pg2[(offers + providers)]
  api -->|4 boostAvailable on 'local-boost: on' pages, notes, nearby shelves| page
  out[(outbound_daily, N7)] --> ml[ML feed rebuild: trips count as reads] --> redis
```
- Boost, never filter: at most 3 places up, nothing removed. Pure, in `packages/shared/src/local.ts`.
- The point is used for one query; answers are `private, no-store`; logs drop query strings.

## Logs and traces (N8)
```mermaid
flowchart LR
  web[Website: instrumentation.ts] -->|fetch + traceparent| api[API: dist/tracing.js]
  api -->|job + trace context, bullmq-otel| q[[BullMQ]] --> w[Worker: dist/tracing.js]
  web & api & w -->|spans, redacted| col[(OTLP collector: Jaeger locally)]
  api & w -->|JSON lines: service, request_id, trace_id| logs[(stdout)]
```
- Off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Health and metrics polls are not traced.
- `RedactingSpanProcessor` runs in `onEnding`, before export: no addresses, browsers, query
  strings or PIN codes leave the process. Same rules as the request logs (`loggablePath`).
