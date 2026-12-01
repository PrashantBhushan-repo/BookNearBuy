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

## Stage F2: design system and app shell (2026-12-02)

### Design tokens: one source for every colour and size
A token is a named value (`--paper`, `--accent`) that every component uses instead of a raw
colour. Change the token and the whole site follows. The tokens live in
`packages/ui/src/styles/tokens.css`. Tailwind's own palette, sizes, radii and shadows are switched
off (`--color-*: initial` in `theme.css`), so `text-purple-500` or `rounded-2xl` does not even
compile. The design rules are enforced by the build, not by memory.

### Two themes with `light-dark()`
Each colour is written once as `light-dark(<light>, <dark>)`. The browser picks one side from
`color-scheme`, which follows the device unless `data-theme` is set. A tiny script in `<head>`
reads the saved choice from `localStorage` before the page paints, so there is no white flash
when someone chose "Night reading". That is also why `<html>` has `suppressHydrationWarning`: the
script changes an attribute before React starts.

### Components on Radix
Menus, dialogs, tabs and selects are hard to make accessible (focus trapping, Escape to close,
arrow keys, screen-reader roles). Radix primitives handle that behaviour and ship no styling;
`packages/ui` adds the look. `class-variance-authority` turns props such as
`variant="primary" size="sm"` into class lists, and `tailwind-merge` lets a page override a class
without conflicts.

### Typographic covers
Most books have no cover we are allowed to store yet. Instead of a grey box, `BookCover` draws a
cover from the title: a hash of title and author picks one of 8 palettes and 3 layouts, so the
same book always looks the same. When F3 stores real covers, the same component shows the
image and falls back to this if it fails to load.

### Accessibility is tested, not hoped for
- `test/contrast.test.ts` reads the token file and computes the WCAG contrast ratio of every
  text and control pair, in both themes.
- Playwright opens every page on a phone and a desktop size, in both themes, and runs axe (an
  automated WCAG checker). It also fails on sideways scroll and console errors.
- Hindi titles get `lang="hi"`, taken from the book's language field, not guessed from the
  letters, because Marathi uses the same Devanagari script.
- Touch targets are at least 40 px on phones.

### Sample data, honestly labelled
The screens were built before the catalogue exists, using real books (ISBNs checked on Open
Library) and invented shops. Anything invented carries a "Sample data" label. Building the screens
first shows exactly which fields F3 and the N stages must supply: reading age, edition, freshness
and distance.

### The audience changed mid-stage
On 2026-12-02 the audience became children aged 6 to 14. Because pages read from one fixture file
and components took plain props, the switch touched data and copy only, not components. Two
lasting effects:
- every book needs a reading age, so F3's schema needs `age_from` and `age_to`;
- India's DPDP Act 2023 treats under-18s as children: verifiable parental consent, and no
  behavioural tracking or targeted ads aimed at them. Accounts will belong to parents with child
  profiles (F5), and recommendations must be designed with that in mind.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| Ship `packages/ui` as TypeScript source | No separate build step; Next compiles it with the app | Only works for apps that compile TS (fine in this monorepo) |
| Self-hosted fonts from npm | No calls to Google at view time; works offline | Fonts add to the repo's install size |
| Remove Tailwind defaults | Off-system colours and sizes cannot creep in | New tokens must be added on purpose |
| Pages `force-dynamic` where freshness shows | "Updated 3 h ago" must be relative to the real time | No static caching for those pages (fine until real data) |
| Vitest limited to `test/` in `apps/web` | Playwright specs in `e2e/` were being run by Vitest and failing | One more config file |

### Questions you should be able to answer
1. A teammate writes `bg-blue-600` in a new component. What happens at build time, and why is that
   better than a code-review comment?
2. A user chose "Night reading", then reloads. Walk through what runs, and in what order, so the
   page never flashes white.
3. The search page must show a Marathi book. What do you set so a screen reader pronounces the
   title correctly, and why not detect it from the Devanagari letters?

