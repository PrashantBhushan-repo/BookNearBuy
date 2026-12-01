# BookNearBuy: learnings

## Stage F1: foundation (2026-12-01)

### Monorepo and Turborepo
One repository holds every app and package. **pnpm workspaces** links them, so `apps/api` imports
`@booknearbuy/shared` as a normal dependency without publishing it. A change to a shared type and
all the code that uses it land in one commit, and the type checker catches mismatches.

**Turborepo** runs scripts across packages in dependency order (`dependsOn: ["^build"]` means
"build what I depend on first"), in parallel where possible, and caches results: an unchanged
package is not rebuilt or retested.

*Trade-off:* more configuration up front, and a stale cache can confuse you (`--force` ignores it).

### Why the API and workers are separate processes
Node runs your JavaScript on one thread. A 50,000-row import inside the API would delay every
user request. A separate worker process means slow work cannot block requests, each can be
restarted or scaled on its own, and a crashing job does not take the API down. They communicate
through a queue in Redis: the API adds a job and answers at once; the worker does it later.

### Queues: retries, backoff, schedules
- **Retries with exponential backoff** wait longer after each failure, giving a struggling
  dependency time to recover.
- **Failed jobs are kept**, so you can see why they failed.
- The heartbeat uses `upsertJobScheduler`: restarting the worker updates the one schedule rather
  than adding another.
- Redis runs with `noeviction` (a full Redis returns errors instead of silently deleting queued
  jobs) and with an append-only file so queues survive restarts.

### What each PostgreSQL extension is for
| Extension | Gives us | Used in |
|---|---|---|
| PostGIS | Locations on the Earth, distance queries, spatial indexes | "Providers near me" (N1) |
| pgvector | Stores embeddings and finds the most similar ones | "Similar books" (R3) |
| pg_trgm | Compares text by 3-letter chunks, so typos still match | Search (F4) |
| unaccent | Treats "Márquez" and "Marquez" the same | Search (F4) |

They are enabled by SQL init **and** the first migration. Init scripts only run on an empty
Docker volume; migrations also reach test and cloud databases. Never enable them by hand.

### Why validate the environment at startup
A missing variable otherwise shows up later as a confusing error, perhaps on the first request in
production. One Zod schema lists what each process needs, converts types (`"3001"` to `3001`),
reports **every** problem at once, and exits. The message names variables but never prints their
values, so passwords do not reach logs.

### Health checks
`/health` probes each dependency with a timeout, so a hung database cannot hang the check. It
returns **503** when degraded, because load balancers act on status codes, and still includes the
body so a person can see which part is down.

### Testing with real services
**Testcontainers** starts a throwaway Postgres (built from the same Dockerfile as local) and Redis
for tests. A mock database could not show that PostGIS or a migration actually works.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| SeaweedFS instead of MinIO | Official MinIO images were removed (Sept 2026) and the free edition archived | Less well known; code only uses the S3 API, so it is swappable |
| `packages/server` | API and worker share config, database and Redis code without importing each other | One more package |
| Explicit `@Inject(...)` everywhere | Dependency injection does not rely on compiler-emitted type metadata, which some build and test tools skip | Slightly more typing |
| ES modules, compiled with `tsc` | NestJS 12 ships as ES modules; `tsc` is the reference compiler | Imports need `.js` endings |
| TypeScript 6, not 7 | The lint tooling does not support 7 yet | Revisit later |
| ESLint 10 with Next's plugin directly | `eslint-config-next` pulls in plugins that stop at ESLint 9, which is deprecated | Fewer React and accessibility rules; add them when compatible (F2) |
| `allowBuilds` list | Install scripts run third-party code, so each is allowed by name | New packages may need an entry |

### Things that broke, and why
1. **Postgres image would not build.** `postgis/postgis:16-3.5` is based on Debian 11, whose
   PostgreSQL package repository was retired. Moved to `16-3.6` (Debian 13). Lesson: pin image
   versions, and expect old ones to stop building.
2. **Web app crashed on start.** Next.js copies Node's `--env-file` flag into `NODE_OPTIONS`,
   which Node rejects. The root `.env` is now loaded in `next.config.ts`.
3. **"API down" just after startup.** The compilers rewrote unchanged files, restarting the API.
   Incremental builds fixed it.

### Questions you should be able to answer
1. A CSV import takes two minutes. Why does the website stay fast, and what carries the work from
   the API to the worker?
2. You delete the Postgres volume and run `docker compose up`. How do the extensions come back, and
   why are they also in a migration?
3. Why does `/health` return 503 instead of 200 with `"redis": "down"`, and why does each probe
   need a timeout?
