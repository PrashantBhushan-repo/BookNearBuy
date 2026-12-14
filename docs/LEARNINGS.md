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


## Stage F3: book catalogue and import (2026-12-02)

### Works and editions
A **work** is the book itself (Matilda); an **edition** is one printing of it (Puffin, 2016,
ISBN 9780141365466). Shops sell editions, but people search for works, so both are stored and
editions point to their work. ISBN-13 is the key for an edition when it has one. Many Indian
books, including every NCERT textbook, have none, so `isbn13` may be empty but is unique when set.

### One write path
Every importer (Open Library seed, CSV, ISBN lookup, reprocess) turns its input into the same
`NormalizedBook` shape and calls `upsertBook`. The rules for merging (update instead of copy, an
ISBN that belongs to another book is skipped, a cover is fetched once) live in one place.
"Upsert" means insert, or update if the row already exists (`ON CONFLICT ... DO UPDATE`), so
running an import twice changes nothing. Postgres's `xmax = 0` tells us whether a row was
inserted or updated, which feeds the "added / updated" counts.

### Reading age: rules you can check
Open Library has no age field, so the age comes from, in order: the school class (Class N is age
N+5 to N+6); mature topics (self-harm, sexual abuse, suicide: never shown, whatever else the
record says); an age or grade written in the subjects ("Ages 9-12"); then rules (picture book
6-7, teen signs 12-14, "juvenile" 8-12). Each book stores where its age came from
(`age_source`), and the database has a check constraint, so an age outside 6 to 14 cannot be
saved even by a bug. The first real run proved why the order matters: popular teen novels are
tagged "Juvenile fiction", and one about self-harm showed up as "Ages 8 to 12". Rules are
estimates, so the book page says so.

### Keep the raw answer
Every Open Library answer is saved in object storage before it is used. When a rule improved,
the `reprocess` job re-read 86 saved pages and fixed 6,500 books in under a minute, with no new
requests to Open Library. Without the raw copies we would have had to fetch everything again.
Lesson learned on the way: only remove a book for a reason about the book itself. "No ISBN" or
"wrong language" depend on which edition a query returned, so the same book could be removed by
one page and added back by the next.

### Background jobs that behave
- The API only records a run and queues jobs, then answers `202 Accepted`. The worker does the
  slow part.
- Open Library is called about once a second, with a User-Agent naming the app. Rate limiting is
  in the client, which is fine for one worker process; several would need a shared limit in Redis.
- A `429` or `5xx` answer is "try later": 5 attempts with waits of 30 s, 1 min, 2 min, 4 min.
  Jobs that fail every attempt stay in Redis (the dead-letter list) and are counted in the run,
  so it still finishes. Two seed pages did exactly that in the real run.
- Job ids such as `cover-<id>` make queueing the same work twice a no-op.
- Job options travel with each job, so the API and the worker register queues with the same
  retry settings.

### Covers: our copy, our sizes
Each cover is downloaded once, resized with `sharp` to 160, 320 and 640 px WebP (never enlarged),
and stored under `covers/<edition id>/`. A **blurhash** (about 30 characters) lets the page draw
a blurred preview before the image arrives. The browser asks the website for `/covers/...`; the
website forwards that to the API, which reads our storage. No outside site is contacted at view
time, and the storage bucket stays private.

### Admin routes before real login
Admin routes need `Authorization: Bearer <ADMIN_API_TOKEN>`. The guard hashes both tokens and
compares them with `timingSafeEqual`, so response time does not reveal how much of a guess was
right. This is a stopgap until accounts and roles in F5.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| Open Library search API for the seed | One request returns a work and its best edition: about 90 requests for 5,000+ books | The monthly dumps would give more, at several GB |
| NCERT from NCERT's own list | Open Library's NCERT records mostly lack ISBNs and are out of date | No ISBNs; a script to rerun when NCERT publishes new books |
| Translations of a textbook are separate works | NCERT gives each language its own code; filtering by language stays simple | 23 "Joyful Mathematics" rows; grouping them is a later improvement |
| Keep English and Indian languages only | The audience is Indian children | Excludes a few books available in India only in other languages |
| Read queries in `packages/server` | API and worker never import the database library directly | One more file to look in |
| Web falls back to sample books | The site still renders when the API is down, and CI needs no backend | Two code paths on the book page until the N stages |

### Things that broke, and why
1. `pnpm catalog` is a built-in pnpm command (for dependency catalogues), so the script is
   `pnpm catalogue`.
2. The first author-name cleaner stripped Hindi vowel signs, so different Hindi authors could
   merge. Now only Latin accents are removed.
3. Deep pages of Open Library ISBN-prefix searches answer 500. The retries and the failed-jobs
   list showed it; the queries were shortened.

### Questions you should be able to answer
1. A new rule says books tagged "Horror" are 12 to 14 at most. Which file do you change, which
   command updates the books already imported, and why does that need no requests to Open Library?
2. Open Library answers 429 to every request for ten minutes during a seed. What happens to the
   jobs, the import run's counters, and the books already saved?
3. Why can the same ISBN not end up on two different books, and what does the importer do when a
   second record claims it?

## Stage F4: search (2026-12-02)

### Two kinds of matching, one query
- **Full-text search** splits text into words (tokens) and keeps them in a `tsvector`, a sorted
  list of words with their positions. A query (`tsquery`) such as `harry & pot:*` asks for every
  word, the last one as a prefix so half-typed words match. `setweight` marks title words A,
  authors B, subjects C, and `ts_rank_cd` scores A matches highest.
- **Trigram matching** (`pg_trgm`) cuts text into three-letter pieces. "matilad" and "matilda"
  share most of them, so `word_similarity` is about 0.6 and the typo still matches. The `<%`
  operator uses a GIN index, with the threshold set for one transaction only.
- A book matches if either way finds it; the score adds both, a bonus for an exact or starting
  title, and a small nudge for books many people read (`ln(1 + readers) / 40`).
- The "simple" text configuration does no English stemming, so Hindi words are indexed exactly
  as written. `unaccent` removes Latin accents ("Éclair" = "eclair") and leaves Hindi alone.

### Generated columns keep the index honest
`search_document` and `search_text` are **generated columns**: PostgreSQL computes them from the
title, authors and subjects on every insert and update, so the search index can never be out of
date with the book. PostgreSQL only allows IMMUTABLE functions there; `unaccent` is STABLE, so
the migration wraps it in an IMMUTABLE function that names its dictionary (the standard
workaround). Author names are copied onto the work (`author_names`) so search needs no join;
`upsertBook` keeps the copy in step.

### Cache with a timeout, never as a dependency
The API caches each distinct search in Redis for two minutes, keyed by a hash of the normalised
question ("DAHL " and "dahl" share an entry). The `x-cache: hit/miss` header shows which. Every
cache call has a 200 ms limit and errors are swallowed: if Redis is slow or down, the answer comes
from PostgreSQL. A cache must make things faster, never make them fail. Short expiry instead of
clearing the cache on import keeps it simple: a new book shows up within two minutes.

### OpenAPI from the same schemas
`/api/v1/openapi.json` is built from the Zod schemas the API already uses to check requests
(`z.toJSONSchema`). Because one source describes both, the documentation cannot drift from the
code. Admin routes are left out: they are for operators, not other apps.

### A flaky test that was not flaky
F3's CI failed with "No such image". Three packages ran tests at once, each building the same test
database image. Testcontainers labels what it builds for cleanup, and when the first package
finished, its cleanup deleted the image the others were about to start. It never failed locally
because the image was already there and the cleanup ran differently. Fix: CI builds the image once
in its own step, and tests only build it when missing (with one retry). Lesson: reproduce in an
environment as close to CI as possible, and read the real log before guessing.

### Looking at results finds data bugs
The first real search showed Harry Potter as "Hindi, age 14":
1. A book took the language of whichever edition a query returned, and the last query to touch it
   asked for Hindi books. Now a book is English when any edition is, and the language filter
   matches any edition, so a parent asking for Hindi still finds the Hindi edition.
2. US "Grade 9-12" tags became ages 14 to 17, clipped to "14". A clipped range now becomes the
   12-to-14 band instead of looking precise.
Both were fixed in existing data with `reprocess`, without asking Open Library again.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| PostgreSQL search, no search engine | One less service; full-text plus trigram covers typos, prefixes and Hindi for thousands of books | Weaker relevance tuning and no transliteration; revisit past ~100k books |
| Offset paging, 50 pages at most | Simple, and the total is shown | Deep pages get slower; nobody reads page 40 of a children's catalogue |
| Filters live in the address | A filtered search can be shared and the back button works | Every change is a new page request |
| Leftover servers stop tests from starting their own | Playwright reuses a server already on its port | Stop old servers (a stale one served old CSS and broke 10 checks) |

### Questions you should be able to answer
1. A parent types "rold dahl matilda". Which of the two matching methods finds Matilda, and what
   would happen if only full-text search were used?
2. Redis is restarted during a busy afternoon. What does a search request do while it is down, and
   how long can a search take at worst because of it?
3. Why are the search columns generated by PostgreSQL rather than written by `upsertBook`, and
   what had to be done to allow `unaccent` inside them?

## Stage F5, feature 1: parent accounts (2026-12-07)

### Who may have an account
India's DPDP Act (section 9) needs a parent's verifiable consent before any child's data is
processed, and rule 10 of the 2025 Rules says the consenting person must be an identifiable adult.
So only parents and guardians get accounts; children will be profiles under them (feature 2). We
record a dated "I am 18 or over" declaration and `adult_check = 'self-declared'`. Rule 10 applies
from about May 2027 and wants a stronger check (identity and age details, or a DigiLocker token),
which the `adult_check` column is ready for.

### Storing secrets safely
- **Passwords** are hashed with Argon2id: slow and memory-hungry on purpose, so a stolen table is
  very expensive to crack. The hash string stores its own settings, so they can be raised later.
- **Session and email-link tokens** are 32 random bytes. Only their SHA-256 hash is stored. A fast
  hash is fine here (unlike passwords) because a random 256-bit token cannot be guessed.
- A link works **once** (`UPDATE ... WHERE used_at IS NULL`, so two clicks cannot both win), for
  one purpose, and expires (24 hours to confirm, 30 minutes to reset). A new link cancels older ones.

### Not leaking who has an account
Sign-up, "forgot password" and "send the link again" give the same answer whether or not the
email is known; the owner of a taken address gets an email instead. A wrong password and an
unknown email give the same message, and an unknown email still runs a full Argon2 check so the
response takes as long. Otherwise anyone could test which parents use BookNearBuy.

### Cookies, CSRF and the same-site check
The session cookie is HTTP-only (page scripts cannot read it, so a script injected into a page
cannot steal it), SameSite=Lax (other sites' forms do not send it) and Secure in production. As a
second lock, every account request must carry an Origin header from our own website (or none, as
with curl). The browser calls `/api/v1/auth/...` on the website's own address, which forwards to
the API, so the cookie belongs to the website. A browser test found that the site opened at
`127.0.0.1` sends a different Origin than `localhost`; `TRUSTED_ORIGINS` lists such local
addresses and stays empty in production.

### Rate limits
Redis counters (`INCR` plus an expiry): 5 wrong passwords per address per 15 minutes, 5 emails
per address per hour, 20 sign-ups per network address per hour. If Redis is down the limits are
skipped and logged, so a cache failure does not lock every parent out. That trade-off favours
availability; a stricter service could refuse sign-ins instead.

### Emails through the queue
The API never sends email while the parent waits. It queues a `send-email` job; the worker sends
it over SMTP, and retries with backoff if the mail server is down. Jobs are deleted once sent,
because they contain one-time links. Locally Mailpit plays the mail server and shows every
message at http://localhost:8025, so testing never emails a real person.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| Email and password (owner's choice) | Familiar; teaches hashing, sessions, resets | Passwords can be reused or phished; passkeys later |
| Sessions in PostgreSQL, not JWTs | Signing out or resetting a password ends sessions at once | One database read per signed-in page (cached for an hour) |
| Built ourselves, not an auth library or service | Learning goal; full control over minimal data | More code to get right, so more tests |
| Self-declared adulthood for now | Rule 10 not yet in force; DigiLocker needs registration | Must be replaced before a public launch |

### Questions you should be able to answer
1. Someone copies the `sessions` table from a backup. Why can they not sign in as any parent, and
   what would change if we stored the raw tokens instead?
2. Why does signing up with an email that already has an account return exactly the same answer
   as a new sign-up, and what happens instead?
3. A page on another website contains a hidden form that posts to `/api/v1/auth/logout`. Which two
   protections stop it from signing a parent out, and how?

## Stage F5, feature 2: child profiles, consent and data rights (2026-12-07)

### Data minimisation
A profile holds only what choosing books needs: a nickname, year of birth or class, board,
reading level, languages and interests from fixed lists. Fixed lists mean no free text, so a
parent cannot accidentally type a school name or a medical detail into a "notes" box. Year of
birth instead of a birthday gives the age to within a year, which is enough for books.

### Consent as data
Consent is not a tick-box that disappears: each one is a row in `consents` with the purpose, the
version of the wording, and when it was given. The profile and its consent are written in one
**transaction**, so a profile can never exist without the consent that allowed it. Deleting the
profile is how consent is withdrawn (DPDP Act section 6(4): as easy to withdraw as to give).

### Authorisation: "not found", not "forbidden"
Every query for a child includes `WHERE account_id = <signed-in parent>`. Another family's child
id gives 404, exactly like an id that does not exist, so nobody can even learn that it exists.
This kind of check (does this row belong to this user?) is the most common thing web apps get
wrong; it has its own tests for read, change and delete.

### Rights over your data
- **Access**: `GET /account/export` returns everything we keep as a JSON file (DPDP section 11).
- **Erasure**: `POST /account/delete` removes the account; `ON DELETE CASCADE` on every table that
  points to it removes children, consents, sessions and links in the same statement (section 12).
  The password is asked again so a phone left signed in cannot wipe a family's account.

### Shelves from what the parent said, not from tracking
DPDP section 9(3) forbids behavioural monitoring of children even with consent. So a child's
shelves come only from declared data: age, languages, interests and class. Every shelf passes the
child's age to the catalogue, so no book outside their range can appear (the rule in CLAUDE.md).

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| Year of birth or class, not date of birth | Enough for books; less personal data | Age can be a year off |
| Fixed interest list | No free text about a child; maps to searches | Parents cannot add their own interests |
| Deleting a profile deletes its consent record | Simple, and nothing about the child is left | No history of past consents for deleted children |
| Password to delete the account | Protects against a borrowed signed-in phone | One more step for the parent |

### Questions you should be able to answer
1. A parent changes the id in `/account/children/<id>/edit` to another family's child. Walk through
   what the API does and why the answer is 404 rather than 403.
2. Why are the child profile and its consent written in one transaction, and what could go wrong
   if they were two separate writes?
3. Which tables does deleting an account touch, and what in the schema makes that a single
   statement?

## Stage F5, feature 3: anonymous activity (2026-12-07)

### Why counts, not histories
DPDP Act section 9(3) forbids "tracking or behavioural monitoring of children", even with a
parent's consent. A history of what one child opened is exactly that. Counts across everyone
are not about anyone. So events carry only `type`, `workId` and a random `visit` id, and the
database keeps only totals: views per book per day, and how often two books were opened in the
same visit. This is also what makes "Families who opened this also opened" work, so the
recommendation stages still get real signal (item-to-item co-occurrence).

### The visit id
A random UUID kept in `sessionStorage`: one per browser tab, gone when the tab closes, replaced
after 30 minutes idle. Not a cookie, never sent with the account, never stored in PostgreSQL. The
worker keeps the last 10 books per visit in Redis for 30 minutes to find pairs, then Redis expires
the key.

### Redis Streams and consumer groups
`XADD` appends an event to a stream; it is fast, so the request never waits for the database. A
**consumer group** lets the worker read events, process them, and then **acknowledge** (`XACK`).
Unacknowledged events stay "pending" for that consumer: after a crash, the next run reads its
pending events first (`XREADGROUP ... 0`) before new ones (`>`). That gives **at-least-once**
processing; counts are written before the acknowledgement, and the test proves an event read
before a crash is counted exactly once. `XDEL` then removes the raw events for good, and
`MAXLEN ~` caps the stream if the worker is ever down.

### BullMQ around the stream
Our rule is that all background work goes through BullMQ. The stream is read by a BullMQ job that
repeats every 10 seconds (`upsertJobScheduler`), so it gets the same retries, logs and
failed-jobs view as every other job, with concurrency 1 so two runs never race.

### Opt-out that needs no account
Browsers with Global Privacy Control send `Sec-GPC: 1` and set `navigator.globalPrivacyControl`.
The page sends nothing, and the API records nothing, so either check alone is enough.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| Options 1 + 3 (Claude's choice, owner delegated) | Clearly within section 9(3); still useful signal | No per-person recommendations, ever, without a new decision |
| Stream in Redis, counts in PostgreSQL | Fast requests; durable, small totals | Two stores to reason about |
| Pairs need 2 sightings | One visit proves little and could expose one family's browsing | Fewer suggestions at first |
| Search clicks count double | Choosing a result says more than opening a page | A tunable guess, to revisit with data |

### Questions you should be able to answer
1. The worker crashes after saving counts for a batch but before `XACK`. What happens on the next
   run, and why is the count still right?
2. Why does `book_pairs` store each pair once with the smaller id first, and what would go wrong if
   (A, B) and (B, A) were stored separately?
3. Point to every place a person could be identified in this feature's data, and explain why each
   one is not there.

## Stage R1: training data and evaluation harness (2026-12-07)

### Why measure before building
A recommender that "looks good" on a few screens can be worse than showing the most popular
books. So before any model, R1 builds a fixed yardstick: the same data, the same split and the
same metrics for every model, with a seed so a number can be reproduced months later.

### Where training data comes from when you do not track children
We never record what a child reads (DPDP section 9(3), our activity policy). Models still need
examples of "people who read X also read Y". **goodbooks-10k** gives that from adults on a public
site, under an open licence (CC BY-SA 4.0). Its books are matched to ours by ISBN, then by title
plus the first author's surname; only books in our 6-to-14 catalogue are used (1,160 books).

### Splitting without leakage
The data has no dates, so each reader's books are shuffled with a fixed seed and cut: about 70%
train, 10% validation, 20% test. No (reader, book) pair appears in two sets. Leakage (a test book
also in training) would make every model look better than it is.

### Two jobs, two inputs
- **Home page:** the model sees only a declared-style profile (age, languages, top interests,
  kinds) built from the reader's training books, the same kind of thing a parent fills in.
- **Also opened:** the model sees one book.
Both must find the reader's held-out books.

### Metrics
- **Recall@10**: share of a reader's held-out books in the top 10.
- **NDCG@10**: like recall, but a hit at the top counts more (divided by log2(position + 1)).
- **Coverage**: share of the catalogue ever recommended. Popularity scores high recall but shows
  about 1% of the books to everyone, which is bad for discovery and for small publishers.
- **Author variety**, and **age violations**, which must be exactly 0 (the house rule).
- **Reachable share**: only about 68% of held-out books suit the reader's age, so a perfect
  model's recall is well below 1. Reporting the ceiling keeps the numbers honest.

### What the baselines say
| Model | Home recall@10 | Also-opened recall@10 | Coverage |
|---|---|---|---|
| Random | 0.003 | 0.003 | 0.83 |
| Open Library popularity | 0.114 | 0.085 | 0.009 |
| Read-count popularity | 0.194 | 0.158 | 0.011 |
| Interest match | 0.079 | 0.158 | 0.263 |
| Co-occurrence | 0.194 | 0.184 | 0.011 |
Popularity is a strong baseline (it usually is); interest matching is varied but misses. R2 to R5
must raise recall without collapsing coverage.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| goodbooks-10k, not the UCSD Goodreads children's set | Clear open licence | Only popular books; 1,160 of ours have data |
| Random per-reader split | No dates in the data | Cannot test "predict what comes next in time" |
| Evaluate on 3,000 sampled readers | A run takes about a minute | Small noise between samples; seed fixed |
| Data files never committed | Size, and the ShareAlike licence | Each machine runs `pnpm ml:data` once |

### Questions you should be able to answer
1. Why can a popularity baseline have high recall but be a poor recommender for BookNearBuy, and
   which metric in the report shows it?
2. What would happen to the scores if the same (reader, book) pair could appear in both train and
   test, and how does the split prevent it?
3. Why does the home-page task give models a declared profile instead of the reader's history,
   even though the history is available in goodbooks-10k?

## Stage R2: cold start and popularity (2026-12-07)

### The cold-start problem
A new child profile has no reading history, and we never record one. So R2 recommends from the
declared profile: age, languages, interests. That is the cold start: recommending with little or
no behaviour. Popularity for the age is the backbone; interests and language adjust it.

### Blending signals
Three signals say "children read this": anonymous views on BookNearBuy, reads by goodbooks-10k
readers, and Open Library logs. Counts are log-scaled (10,000 reads is not 1,000 times better than
10) and scaled to 0..1. A book with **no** reading data gets its Open Library score instead of 0:
missing data is "unknown", not "unpopular". Without this, every Hindi and NCERT book would sink.

### Tuning without fooling yourself
Settings are chosen on the **validation** split and reported once on the **test** split. If you
tune on test, the score you report is optimistic. Pure accuracy chose plain popularity and ignored
interests, because the held-out books are mostly famous; so the rule is "within 5% of the best
NDCG, take the widest coverage". Choosing the objective is a product decision, not just maths.

### Precompute, then serve
The ML service writes 183 ranked lists (per age, per age and interest, per age and language) to
Redis in about 2 seconds. A new build goes under a new id and `rec:current` switches to it in one
step, so a reader never sees half a build; old builds expire. The API only reads lists and looks up
book cards: milliseconds, no model in the request. If the lists are missing, it falls back to the
catalogue so pages always have books.

### Child safety is part of recommending
Popularity amplifies whatever is in the catalogue: an adult romance mis-shelved as "children's" can
rank fifth. Before ranking, `notForChildren` removes books with strong adult tags, weak adult tags
with no youth tag, and a short editorial list. Rules from noisy data need both tests on real
examples (Haunting Adeline out, Tom Sawyer in) and a person who can overrule them (the admin tool,
still to come).

### Two sessions, one folder
Two Claude sessions edited the same working folder and branch at once and nearly overwrote each
other. Git tracks commits, not who is editing right now. Rule: one session per folder; for
parallel work, give each a git worktree (its own folder and branch). Save before untangling: the
mixed state went to a branch first, so nothing could be lost.

### Decisions
| Decision | Reason | Trade-off |
|---|---|---|
| At most 2 books per author | A shelf of ten Harry Potters helps nobody | Recall 0.192 to 0.156 against plain popularity |
| Interests as their own shelves | Parents' choices stay visible; the main shelf stays strong | More shelves to show |
| Lists in Redis, rebuilt hourly | Fast pages, no model in requests (architecture rule) | Up to an hour stale |
| Editorial adult list in code | Stops known mis-shelved adult books today | Needs an admin tool to scale |

### Questions you should be able to answer
1. Why does the tuner pick settings on the validation split, and what would be wrong with picking
   them on the test split?
2. A Hindi picture book has no goodbooks-10k readers. Walk through how its score is computed now,
   and what it would have been before the fairness fix.
3. The ML service is down when the worker starts. What happens to the rebuild job, what does a
   parent see on "Books for Asha" meanwhile, and how do the lists come back?

## Feature A: book review tool (2026-12-07)

**What it is.** Editors check the books our rules let in. They can approve a book, set its
reading age by hand or hide it with a reason. Every decision goes into an audit table, `book_reviews`.

**Concepts and decisions**
- **Soft delete (hide) instead of delete.** A hidden book stays in `works` with `hidden_at` set.
  If we deleted it, the next Open Library import would add it again as if it were new. Keeping
  the row is how we "remember" the decision. The reprocess job also skips deleting any reviewed
  book, for the same reason.
- **One choke point for visibility.** Every public read builds on `summarySelect`, so it reads
  from `(select * from works where hidden_at is null)`. Changing that one place hides a book from
  search, lists, the book page, ISBN lookup, related, trending and recommendations together.
  PostgreSQL inlines the subquery, so the indexes still work. Only the review tool passes `ALL_WORKS`.
  The ML catalogue query has the same filter, so rebuilt lists never contain hidden books.
- **Editor wins on conflict.** `upsertBook` uses `INSERT ... ON CONFLICT DO UPDATE`. Inside
  the update, `works.age_from` means the stored row and `excluded.age_from` means the incoming
  row. A `CASE WHEN works.age_source = 'editor'` keeps the editor's age. The hidden columns are
  simply never in the update, so imports cannot unhide.
- **Audit trail in the same transaction.** The book update and the `book_reviews` insert run in
  one transaction: there is never a change without a record, or a record without a change. The
  trail stores the account id but shows only "editor" or "admin token", so it can be shown
  without revealing emails.
- **Two ways in, one guard.** `EditorGuard` accepts the bearer token (scripts) or a session
  cookie of an account with `is_admin`. It records which one it was for the audit trail.
  Because a browser is involved, `SameSiteGuard` runs first (CSRF protection). Only the token can
  make someone an editor, so an editor cannot promote others.
- **Debounced rebuild.** Each review adds a delayed BullMQ job with `deduplication: { id, ttl }`.
  Ten reviews in 30 s produce one rebuild of the recommendation lists, not ten. Hiding needs no
  rebuild to be safe: `summariesByIds` already drops hidden ids when serving the lists.
- **Queue order = risk × reach.** Teen-only ages and rule-guessed ages first, then the books
  families open most. A wrong age on a popular book reaches the most children.

**Trade-offs**
- Editors are made with a token call, not an invite flow: simpler, but there is no UI for it.
- The mature-tag flag is computed in TypeScript (it reuses `hasMatureTopic`), so it is shown
  on each book but cannot be used to sort the queue in SQL.
- An age change reaches the precomputed lists about 30 s later. Hiding takes effect at once.

**Questions you should be able to answer**
1. Why does hiding a book keep its row instead of deleting it, and what would go wrong with a delete?
2. In `ON CONFLICT DO UPDATE`, what is the difference between `works.age_from` and `excluded.age_from`?
3. Why must the book update and the audit insert be in one transaction, and why does the
   review route need `SameSiteGuard` while the token-only routes do not?

## Stage R3: content-based recommendations with embeddings (2026-12-07)

**What it is.** Every book's own text (title, subtitle, authors, kind, subject tags) becomes 384
numbers, an *embedding*, from the multilingual model `intfloat/multilingual-e5-small`. Books about
similar things get similar numbers, even across languages: The Jungle Book sits next to a Hindi
jungle story. For each book we precompute the 40 closest books, and the book page shows them as
"More like this".

**Concepts and decisions**
- **Embedding and cosine similarity.** Vectors are normalised to length 1, so the dot product of
  two of them is their cosine: 1 for the same direction, lower for less alike. For 6,546 books
  an exact matrix product in numpy takes seconds; an approximate index (HNSW) only pays off at
  hundreds of thousands of books.
- **pgvector for storage, Python for maths.** Embeddings live in PostgreSQL (`vector(384)`) next
  to the books they describe, so they are backed up and deleted with them (foreign key, cascade).
  Similar lists go to a plain table, `work_similar`; the API reads it with an ordinary join and
  re-checks reading ages and hidden books, exactly like "families also opened".
- **Incremental by hash.** Each embedding stores a hash of the text *and the model name*. A
  refresh embeds only books whose hash changed: the first run took 213 s, the next 6.6 s.
  Changing the model changes every hash, so everything is re-embedded automatically.
- **Background only, one job at a time.** A worker job asks the ML service to refresh at start-up
  and daily. The recommendations queue runs one job at a time, so a long refresh never competes
  with the hourly list rebuild. Nothing is embedded during a user request.
- **Heavy dependency kept optional.** PyTorch is large. `sentence-transformers` is in an optional
  uv group (`embed`); CI and tests use `HashingEncoder`, a tiny deterministic stand-in that
  makes texts with shared words close. The real model is checked by hand and by the report.
- **A metric is not a decision.** Interest matching by meaning looked harmless by the numbers,
  and the usual rule would have chosen the loosest setting. Reading the books it added showed a
  Tamil language textbook on the "space" shelf. We kept keyword shelves. Offline, "more like this"
  also loses to popularity, because the test readers are adults reading famous books. It ships
  for a reason the metric cannot see: coverage (every book has a list; pairs covered 0 books).
- **Reserved words.** A query failed because `similar` is a reserved word in PostgreSQL
  (`SIMILAR TO`); the CTE was renamed `closest`.

**Trade-offs**
- Book text is short (no descriptions yet), so thinly tagged books get weak lists. Fetching
  descriptions from Open Library is allowed and would help; left as a follow-up.
- Exact search is simple and correct but grows with the square of the catalogue.
- The model download (about 470 MB) and PyTorch make the ML service heavier to run locally.

**Questions you should be able to answer**
1. Why is the dot product of two normalised embeddings their cosine similarity, and why do we
   compare only books whose reading ages overlap?
2. How does the text hash make the refresh incremental, and what happens when we change the model?
3. The interest-by-meaning setting passed the metric rule. Why did we still not ship it, and
   why did "more like this" ship although it scored worse than popularity offline?

## Stage R4: collaborative filtering (2026-12-10)

**What it is.** "Readers who liked this also read": for each book, the books that the same
readers also read. The counts come from goodbooks-10k (public, anonymous adult readers) and from
our own anonymous "opened in the same visit" totals. The book page shows ours first, then the
public ones.

**Concepts and decisions**
- **Collaborative filtering.** Instead of reading a book's text (R3), it learns from who read
  what. Two flavours were compared. *Item-to-item counts*: put reads in a readers x books
  matrix X of 0s and 1s; then `X.T @ X` is a books x books matrix whose cell (a, b) is how
  many readers read both a and b. *ALS (alternating least squares)*: learn a short vector for
  every reader and every book so that their dot product predicts "read it"; related books are
  books with close vectors.
- **Measure, then choose.** ALS was tuned on the validation split over 64 settings, then scored
  once on the test split beside the baselines. Plain counts won (NDCG@10 0.138 against 0.098).
  With about 1,000 books and a few thousand readers there is too little data for the factors
  to learn more than counting already sees; the best ALS setting was the smallest one. The
  code and report are kept so the decision can be rechecked when we have more data.
- **Sparse matrices.** Most readers read a few dozen of 1,155 books, so X is almost all zeros.
  `scipy.sparse` stores only the ones, and the product takes about a second.
- **Accuracy is not the only goal.** Capping each list at two books per author lowers NDCG by
  about 11% but raises author variety from 0.58 to 0.78. A child scrolling a shelf of six
  Rick Riordan books learns nothing new; we chose variety and wrote down its cost.
- **Privacy by design.** Only book-to-book counts are used, summed over everyone. No child's
  own history is an input, so this is not behavioural monitoring (DPDP s.9(3)). The public
  source is credited on the shelf and in the privacy notice (CC BY-SA asks for attribution).
- **Two sources, one list, in SQL.** `relatedBooks` puts both sources in one `union all` with
  a tier (0 for ours, 1 for public), then `distinct on (id)` keeps each book once at its best
  place. Ages and hidden books are checked at read time, as for every shelf.
- **Heavy, optional dependencies.** `implicit` is needed only to rerun the evaluation, so it
  sits in an optional `eval` group like `embed`; the service and CI do not install it.

**Trade-offs**
- Only books that appear in goodbooks-10k (1,155 of 6,546) get a public list; Hindi and NCERT
  books rely on our own pairs and "more like this".
- Raw counts favour very popular books (Harry Potter follows Matilda). Normalising fixed that
  only by losing accuracy; balancing it is R5's job.
- The lists are rebuilt daily, so a new book waits up to a day for its list.

**Questions you should be able to answer**
1. Why does `X.T @ X` count, for every pair of books, how many readers read both, and why do
   we keep only each reader's first 50 books?
2. ALS is a more advanced method, so why did plain counts win here, and what would make you
   test ALS again?
3. How does the `relatedBooks` query keep a book that is in both lists only once, and why is
   a child's own reading history never part of R4?

## Stage R5: hybrid ranking and variety (2026-12-11)

**What it is.** A two-stage recommender, the shape most large systems use. Stage one gathers a
few hundred *candidates* cheaply from every method we have (popularity, interests, languages,
"read together", "more like this"). Stage two *ranks* them with a learned model. A last step
re-orders for *variety*. The result is "Picked for <name>", the first shelf on a child's page.

**Concepts and decisions**
- **Learning to rank (LambdaRank).** Instead of predicting "will they read it" for each book
  alone, the model sees one group per reader and learns to put books they read above books they
  did not. LambdaRank weighs each swap by how much it would change NDCG, so it optimises the
  metric we report. LightGBM builds it from small decision trees.
- **Three-way split of readers.** Fit readers train the model, tune readers choose its settings
  and the decision, test readers are used once at the end. Choosing on test would make the test
  score optimistic.
- **Find the fair baseline.** R2's own score looked worse than it is offline: it applied the
  author cap before removing already-read books. The fair comparison is R2's order on the same
  candidates. Without spotting that, R5 would have looked 37% better instead of 14%.
- **A model only learns what its data shows.** The training readers are adults reading English,
  so language never varied and the model gave it zero weight; a Hindi-only child got no Hindi
  books. What a parent explicitly asked for (languages) is applied as a rule after the model.
  Always look at real output for people unlike the training data.
- **MMR (maximal marginal relevance).** Pick books one at a time by
  `lambda x relevance - (1 - lambda) x similarity to the closest book already picked`.
  lambda 0.9 cost 3% NDCG and made lists clearly more varied.
- **Centring embeddings.** e5 vectors share a large common direction: any two books scored
  about 0.84. Subtracting the average vector first makes unrelated books score near 0, which is
  what a similarity penalty needs.
- **Privacy by design.** Lists are keyed by a hash of the declared profile, not a child id, and
  computed only from what a parent declared. The "session" source in the original plan was
  dropped as behavioural monitoring of children (DPDP s.9(3)).
- **Same key in two languages.** Python and TypeScript must agree on the age (JavaScript's
  `Math.round(8.5)` is 9, Python's `round(8.5)` is 8) and the key; both tests pin one value.

**Trade-offs**
- The ranker leans on reading counts (41% of its gain), which favour famous English books.
- Interests are not boosted in "Picked for"; offline data cannot show whether that is right,
  and the interest shelves cover them.
- A model file is committed and must be retrained (`eval:r5`) when features change.

**Questions you should be able to answer**
1. Why does a two-stage recommender gather candidates first and rank second, and why is the
   ranker trained on groups (one per reader) rather than on single books?
2. Why did the first R5 list give a Hindi-reading child no Hindi books, and why is the fix a
   rule rather than more training?
3. What does the MMR lambda trade, and why did the embeddings need centring before it worked?

## Stage R6: feed serving and home page (2026-12-11)

**What it is.** The home page now is the recommendation feed. A signed-in parent lands on
"Books for <child>"; anyone else picks an age. One API call returns every shelf, built from the
lists the ML service precomputed, in about 15 ms.

**Concepts and decisions**
- **Round trips, not work, make pages slow.** The old child page asked Redis and PostgreSQL once
  per shelf, waiting for each answer before the next. Now all list reads go in one Redis
  *pipeline* (many commands sent together, one reply) and all book cards come from one
  `where id in (...)` query. Seven shelves: p50 15 ms, p95 22 ms.
- **Measure where time goes: Server-Timing.** The API adds `Server-Timing: redis;dur=4,
  db;dur=9`; the browser's network panel shows it beside each request. Measuring before and
  after is how you know an optimisation worked.
- **Plans, then assembly.** Each shelf is a small plan (where its books come from, how to show
  it); one assembler turns any list of plans into shelves with the same rules (each book once,
  at least three books). Child pages and the age view share it.
- **Optional sign-in.** `OptionalSessionGuard` attaches the parent when the cookie is valid and
  lets everyone else through, so one route serves both.
- **State in the address.** `/?age=11` and `/?child=...` are links: server-rendered, shareable,
  back-button friendly, and nothing is stored about a visitor (no cookie for the age).
- **Graceful degradation.** Redis reads have a 300 ms limit; past it the page uses the
  catalogue's own order and says so. One e2e run hit it once under parallel load, which is
  the fallback working, and why the message must not claim the lists are "being prepared".

**Trade-offs**
- Pages are assembled per request rather than cached whole: a few milliseconds more, but no
  stale pages after a book is hidden or an age is corrected.
- The age picker defaults to 8 for visitors; a parent's child decides it for them.

**Questions you should be able to answer**
1. Why does one Redis pipeline beat seven separate reads even though Redis does the same work?
2. What does the Server-Timing header tell you that the total response time does not?
3. Why are the age and child switchers links rather than buttons that change state in the
   browser, and what does that mean for privacy?

## Stage R7: experiments and monitoring (2026-12-11)

**What it is.** The "Popular for age N" shelf is now an online experiment: each page shows R2's
order or R5's ranking at random, and we count per day how often each was shown and clicked.
Prometheus and Grafana watch the service: feed speed, list freshness, queues and the ML jobs.

**Concepts and decisions**
- **Offline wins are hypotheses.** R5 beat R2 on goodbooks readers (adults). Whether families
  open more children's books from it can only be measured online, by showing both.
- **A/B testing without tracking.** The textbook design puts each user in a fixed bucket by
  hashing their id. We will not create an id for children (DPDP s.9(3)), so the variant is
  chosen per page and forgotten. Each page view is an independent trial; we lose effects that
  build over repeat visits, and we gain that nothing about a person exists.
- **Impressions and clicks as proportions.** The click rate is clicks / impressions. Compare
  two with a pooled two-proportion z-test; show each with a **Wilson interval**, which stays in
  0 to 1 when clicks are few.
- **Sample ratio mismatch.** With 50/50 assignment the impressions should split evenly. A
  chi-square test on the split catches broken counting (a variant that errors more, a bot)
  before anyone trusts a rate.
- **Power.** To notice a 20% lift on a 10% click rate (80% of the time, at 5%) needs about
  3,841 impressions per variant. Below that the report says "too early", because a gap in a
  small sample is mostly chance, and peeking until p < 0.05 inflates false wins.
- **Idempotent counting.** Redis keeps the day's running total; the worker copies it with
  `greatest(old, new)`. Running the copy twice, or after a crash, gives the same table.
- **The four golden signals.** Latency (request histogram by route template), traffic
  (request rate), errors (5xx share), saturation (queue depth). Plus what is specific to us:
  how old the lists are, feeds that fell back to the catalogue, ML job durations.
- **Histograms, not averages.** Prometheus histograms count requests per time bucket, so p95
  can be computed over any window and summed across instances. An average hides the slow tail.
- **Label cardinality.** Each label value is a new time series. Labels use route templates
  (`/books/:slug`), never URLs or ids: that keeps Prometheus small and keeps people out of it.
- **Alerts as code, tested.** Rules live in `infra/prometheus/alerts.yml` with promtool tests
  that check they fire, and stay quiet, at the right minute. CI runs them.

**Trade-offs**
- Per-page randomisation (privacy) over per-user buckets (measures long-term effects).
- Shelf-level clicks (enough for rates) over book-level (finer, but more data).
- The API reports the worker's queues instead of a metrics port on the worker: simpler, but
  queue numbers disappear if the API is down (and `ApiDown` fires).
- No Alertmanager yet: alerts are visible in Prometheus, not sent.

**Questions you should be able to answer**
1. Why do we choose the variant per page instead of per family, and what can that design not
   measure?
2. Why does the report check the 50/50 split before it looks at click rates?
3. Why is `route="/books/:slug"` a good metric label and `url="/books/matilda-ol45883w"` a bad
   one?


## Stage N1: provider directory and PostGIS (2026-12-11)

**Concepts**
- **`geography` against `geometry`.** `geometry` does flat maths in the units of its
  coordinate system (degrees for 4326, which are useless as distances). `geography` works on
  the curved earth and returns metres. For "within 10 km" across India that is exactly right.
- **Spatial indexes (GiST).** A GiST index stores bounding boxes in a tree. `ST_DWithin(a, b,
  r)` can ask it "which boxes come within r?" and check only those rows; `ST_Distance(a, b) < r`
  cannot use the index and reads every row. `EXPLAIN` shows the difference: a bitmap index scan
  on `providers_location_idx`.
- **KNN with `<->`.** `order by location <-> point limit 1` walks the index from the nearest
  box outwards: the fastest way to ask "what is closest" when there is no radius. Used with
  `cross join lateral` to give each place its nearest PIN code centre.
- **Upsert with a natural key.** `(source, source_ref)` (for example `osm`, `node/123`) is unique,
  so importing the same file twice updates rows instead of duplicating them.
  `returning (xmax = 0) as inserted` tells new rows from updated ones in one statement.
- **Soft "gone" handling.** A place missing from a new extract is hidden, not deleted, and
  comes back if it reappears. Hiding is skipped if any line failed, so a broken file cannot
  empty the directory.
- **Open data licences.** ODbL (OpenStreetMap) is share-alike for databases: credit it, and
  offer any derivative database used publicly under the ODbL. CC BY 4.0 (GeoNames) needs credit
  only. Licences decide the architecture too: the public Overpass API is not for app backends,
  so we prepare a national extract offline.
- **Location minimisation.** Three decimal places of latitude are about 110 m. Rounding in the
  browser means the precise point never exists outside the device; `no-store` and path-only
  logs mean the rounded one is not kept either.

**Decisions and trade-offs**
- Offline extract (fresh only when re-run, 1.7 GB download) over live Overpass (always fresh,
  but against its usage policy and a network call per visitor).
- PIN code centres fill only city and state: a centre is not a boundary, and filling the area
  gave wrong neighbourhoods.
- A list before a map: the list answers "which is nearest" and is accessible by default; the
  map waits for a tile decision.
- Straight-line distance now; road distance or travel time needs a routing engine (later stage).

**Questions you should be able to answer**
1. Why does `ST_DWithin(location, point, 10000)` use the index when
   `ST_Distance(location, point) < 10000` does not?
2. What does rounding a location to 3 decimal places protect, and what does it cost the family?
3. If we add bookshops that sign up with us to the same table as OpenStreetMap places, what
   does the ODbL ask of us, and why are prices not affected?

## Stage N2: offers and provider portal (2026-12-11)

**Concepts**
- **Money as integers.** Binary floating point cannot store 0.1 exactly (0.1 + 0.2 is
  0.30000000000000004). Storing paise as integers keeps sums and comparisons exact; convert to
  rupees only for display.
- **A natural unique key and upsert.** `unique (provider_id, edition_id, type)` says what "the
  same offer" means. `insert ... on conflict do update` makes saving idempotent: the shop can
  press Save twice, or a feed can send the same row daily, and there is still one offer.
- **Detecting a real change in SQL.** `(old columns) is distinct from (new columns)` compares
  rows and treats NULLs as equal to each other, unlike `=`. That one expression decides whether
  `source_updated_at` moves.
- **Authorisation by membership, not by id secrecy.** Knowing an offer's id is not enough: every
  query is filtered by `provider_id`, which the server checked against `provider_members` for
  the signed-in account. Places you do not manage answer 404, so a stranger cannot even
  tell whether an offer id exists.
- **Defence in depth.** The same rules live in Zod (friendly messages at the edge) and in CHECK
  constraints (nothing can bypass them, including future bulk imports).
- **Transactions with row locks.** Deciding a claim reads it `for update`, so two editors
  pressing Approve at once cannot both add the place; the second sees "already approved".
- **Async user flows.** An ISBN we do not have triggers a background lookup and a 202 answer.
  The job id makes the lookup happen once, and its final state tells us whether retrying helps.

**Decisions and trade-offs**
- Direct writes from the portal (fast feedback) against queueing everything (uniform, but a
  spinner for a one-row change). Bulk sources will queue.
- Human verification of claims (slow, but stops anyone posting prices for a shop they do not
  run) against automatic approval by email domain (most small shops have none).
- Offers stored now, shown in N6: keeps this stage small and testable.

**Questions you should be able to answer**
1. Why does saving the same offer twice not create two rows, and which column tells you whether
   the shop actually changed anything?
2. Why do other places' offers answer 404 rather than 403?
3. Why are prices stored as paise in an integer column instead of rupees in a decimal or float?

## Stage N3: CSV and Excel stock import (2026-12-12)

**Concepts**
- **Parse, then validate, with one schema.** The file parser only turns cells into candidate
  offers; `offerInputSchema` (the same one the portal form uses) decides what is valid. Two entry
  points, one set of rules, so a file can never save what the form would refuse.
- **Pure core, effectful shell.** `stock-file.ts` takes bytes and returns rows and problems with
  no database or network, so it is tested in milliseconds; `StockImporter` wraps it with
  storage, PostgreSQL and the queue.
- **Claim check pattern.** Big payloads go to object storage and the job carries only a
  reference (the import id). Redis stays small, retries read the same bytes, and the HTTP
  request returns 202 at once.
- **Idempotent bulk upserts.** Uploading the same file twice changes nothing but
  `last_verified_at`, because the upsert compares old and new values (from N2).
- **Spreadsheet realities.** Excel stores long numbers as floating point; once a CSV holds
  `9.78014E+12` the ISBN's last digits are lost for good. Some locales save CSV with semicolons
  and a byte order mark. An `.xlsx` file is a zip archive (it starts with `PK\x03\x04`), which
  is a cheap first check before parsing.
- **Fail safe on destructive steps.** "Full stock list" can mark many books out of stock, so it
  runs only after a file with no failed rows, and it marks rather than deletes.

**Decisions and trade-offs**
- Queue the import (the shop waits a few seconds, but a 5,000-row file never times out a
  request) instead of reading it in the API.
- Waiting rows are not saved automatically after their lookup: simpler and predictable, at the
  cost of asking the shop to upload again. Storing pending rows is possible later.
- A small `.xlsx`-only reader over a full Excel library: fewer dependencies and less attack
  surface, but no `.xls` and only the first sheet.

**Questions you should be able to answer**
1. Why does the upload answer 202 with the import, and where does the file live while the worker
   reads it?
2. A shop's full stock list has one row with a bad price. What happens to books missing from
   the file, and why?
3. Why can the ISBN `9.78014E+12` not be repaired by the importer, and what should the shop do?

## Stage N4: partner webhooks (2026-12-12)

**Concepts**
- **HMAC signatures.** HMAC-SHA256(secret, message) can only be produced by someone who knows the
  secret, and any change to the message changes it. Signing `timestamp.body` and refusing old
  timestamps stops a captured message from being replayed. The signature is checked over the raw
  bytes (`rawBody`), before parsing: JSON re-serialised by us could differ from what was signed.
- **Constant-time comparison.** `timingSafeEqual` takes the same time whether the first or the
  last character differs, so an attacker cannot guess a signature byte by byte from timings.
- **Key derivation.** Secret = HMAC(server key, endpoint id + version). Deterministic, so nothing
  secret is stored; a new version is a new, unrelated secret.
- **Idempotency.** Senders retry, so "exactly once" really means "at least once, made harmless":
  the partner's `eventId` plus a unique key make a repeat a no-op. Redis is the fast check, the
  database the lasting one; a fixed BullMQ job id makes queueing idempotent too.
- **Ordering with timestamps.** Delivery order is not event order. A conditional upsert
  (`do update ... where last_verified_at <= excluded.last_verified_at`) applies a message only
  when it is newer than what we have: last-writer-wins by event time, not arrival time.
- **Accept fast, process later.** The HTTP handler validates, records and queues, then answers
  202; the work happens in a worker with retries, so slow writes never cause partner timeouts.

**Decisions and trade-offs**
- Derived secrets (no secret at rest, but one key protects all) against random stored secrets
  (independent, but the table must be encrypted or treated as secret).
- One address per place: simple to explain; chains with branches get one per branch.
- Store the whole message (easy to see and re-run what happened, more rows) against storing only
  counts.

**Questions you should be able to answer**
1. Why is the timestamp inside the signed text, and what attack does the 5-minute window stop?
2. A partner's message is sent twice and a third, older message arrives last. Walk through what
   each does to the offer and why the price ends up right.
3. Why does the API check the signature against `rawBody` instead of `JSON.stringify(body)`?

## Stage N5: scheduled sync, online sellers and rentals (2026-12-12)

**Concepts**
- **Pull versus push.** Webhooks (N4) are push: the partner tells us. A feed is pull: we ask on
  a schedule. Pull works with partners who can only publish a list, at the cost of data being
  up to one interval old; the UI shows how fresh every price is either way.
- **A job scheduler plus a "due" column.** BullMQ's `upsertJobScheduler` fires one small job a
  minute; the real schedule lives in PostgreSQL (`next_run_at` per feed), so adding, pausing or
  "run now" is just an update, and the queue never holds thousands of repeating jobs.
- **`FOR UPDATE SKIP LOCKED`.** Rows another transaction has locked are skipped instead of
  waited for, which makes a table a safe work queue: two schedulers each claim different feeds,
  never the same one twice.
- **SSRF (server-side request forgery).** When our server fetches an address someone typed, that
  person could point it at `127.0.0.1`, the cloud metadata address `169.254.169.254` or a private
  network. We resolve the host first and refuse private ranges (`net.BlockList`), refuse
  redirects (they could lead there afterwards), cap time and size, and allow only http(s).
- **HTTP conditional requests.** The server sends an `ETag` (a fingerprint of the content); we
  send it back as `If-None-Match`, and an unchanged feed answers `304 Not Modified` with no body.
- **Retryable versus permanent errors.** A 503 may work in a minute, so the job throws and BullMQ
  retries with exponential backoff; a 404 or broken JSON will not fix itself, so it is recorded
  for a person at once instead of wasting retries.
- **Snapshot semantics.** A feed lists everything the partner has now, so a book missing from it
  is out of stock. That is only safe after a complete, clean read, and only for offers that came
  from the feed: never for what the place entered itself.

**Decisions and trade-offs**
- Schedule in the database (easy to inspect and change, one claim query a minute) against one
  BullMQ repeating job per feed (no polling, but jobs to keep in step with the table).
- Refuse redirects (some honest feeds move and must be re-entered) for a simpler SSRF guard.
- Check DNS before the request (simple, catches mistakes and most abuse) instead of pinning the
  resolved address into the connection (also stops DNS rebinding; planned for N8).
- Online sellers live in `providers` with no location rather than in a table of their own: one
  offers table, one write path, one ranking later; pages must handle a missing map.

**Questions you should be able to answer**
1. Two worker processes run the scheduler in the same second. Why is no feed read twice, and why
   does a crash in the middle not make a feed run again and again?
2. An editor adds `http://169.254.169.254/latest/meta-data` as a feed in production. Which check
   refuses it, and why are redirects refused too?
3. A seller's feed stops listing a book, and the same day one item in the feed has a bad price.
   What happens to the missing book's offer, and to an offer the shop typed into the portal?

## Stage N6: ranking engine and compare page (2026-12-12)

**Concepts**
- **Lexicographic ranking.** Sort by several keys in order: trust (fresh and in stock), then
  distance band, then price, then freshness. Each key only breaks ties of the ones before it.
  Bands turn a continuous distance into a few buckets, so price can matter among places that
  are about equally near.
- **Great-circle distance (haversine).** The shortest path over a sphere between two
  latitude/longitude points. Good to about 0.5% on Earth, which is plenty for "1.4 km". Real
  travel distance needs a road network (routing), which we do not have.
- **Cache what is shared, compute what is personal.** The live offers of an edition are the same
  for everyone, so they are cached in Redis once per edition. The family's point is applied per
  request. This keeps the hit rate high and keeps locations out of the cache.
- **Freshness as trust.** Each source makes a different promise (a webhook says "this changed
  now", a weekly file says "this was true on Monday"), so each gets its own "may have changed"
  threshold, and old offers are hidden rather than shown as fact.
- **State in the URL.** Server-rendered pages cannot read localStorage, so the browser puts the
  point into the address (`?pin=440012`). The page can then be shared, reloaded and rendered on
  the server; only the query string carries it, and our logs drop query strings.

**Decisions and trade-offs**
- Bands then price (a fair trade between a short walk and a lower price) against a single
  weighted score (smoother, but its weights are hard to explain to a parent).
- Rank in the API with code shared with the tests, against in SQL (fast, but harder to test and
  cache without the point).
- A 60-second cache (cheap, may show a price up to a minute old) against clearing keys from
  every write path (instant, but four writers must remember to do it).

**Questions you should be able to answer**
1. A used copy costs ₹150 at 1.2 km and ₹90 at 6 km; a new copy costs ₹299 at 0.8 km. In what
   order does the page show them, and which is "Cheapest to own"?
2. Why does the Redis key contain only the ISBN, and what would go wrong (for speed and for
   privacy) if it contained the family's point?
3. A webhook offer was last confirmed 60 hours ago and a portal offer 60 hours ago. Which one is
   marked "may have changed", and why do the two sources get different limits?

## Stage N7: redirect and click tracking (2026-12-12)

**Concepts**
- **Redirect endpoint (`302 Found`).** The link on our page points at our own `/r/:offerId`; the
  server answers with a `Location` header and the browser follows it. This puts one place in
  between where we can count, check the offer is still listed and pick the destination, without
  slowing the family down (one primary-key lookup, one Redis increment).
- **Open redirects.** A redirect that takes its target from the URL (`/r?to=https://evil`) lets
  anyone use our domain to disguise a link. Ours takes only an offer id; the target comes from
  our database, and an offer's own link is used only when it is on the same site as the place's
  website (`isSameSite`, which also refuses look-alikes such as `paperkite.in.evil.com`).
- **Referrer policy.** Browsers tell the next site which page the visitor came from. Our book
  page's address can hold the family's PIN code, so the redirect says `Referrer-Policy:
  no-referrer` and the link says `rel="noreferrer"`; `noopener` stops the new tab from reaching
  back into ours (`window.opener`).
- **Fetch metadata (`Sec-Fetch-*`).** Browsers add headers that scripts cannot set: where the
  request came from (`same-origin`, `cross-site`) and what kind it is (`navigate` for a person
  following a link). Requiring both keeps crawlers, link previews, prefetches and other sites'
  links out of the counts without cookies or fingerprinting.
- **Aggregate at write time.** The click becomes `HINCRBY day-hash "place|edition|action"`, so
  no event with a time and a browser ever exists. The worker copies the day's totals to
  PostgreSQL with `GREATEST`, which makes the copy idempotent and never lowers a count.

**Decisions and trade-offs**
- Count in Redis and copy every 5 minutes (fast, no write per click on PostgreSQL; the portal
  is up to 5 minutes behind) against inserting a row per click (instant, but a table of events
  that grows and invites per-visitor analysis).
- Trust Sec-Fetch headers (no identifier needed; a determined script can fake them) against a
  per-address rate limit (needs the visitor's address, which the website's proxy hides anyway
  and which we prefer not to handle).
- Same-site links only (a seller cannot point children at an unrelated site; a seller whose
  shop runs on a marketplace domain loses deep links) against any https link (more useful,
  but our domain would vouch for whatever a listing says).
- Check "still listed" at click time (a family never lands on a shelf we stopped showing) against
  trusting the page (one query fewer, but the page can be a minute behind).

**Questions you should be able to answer**
1. Why is `/r/:offerId?to=website` not an open redirect, while `/r?url=https://…` would be?
   What stops a shop from sending children to an unrelated site through its offer link?
2. A family on `/books/matilda?pin=440012` taps "Go to seller". List everything the seller's
   site can learn about where they came from, and which header or attribute removes each.
3. WhatsApp fetches `/r/<id>` to draw a link preview, Chrome prefetches it, and a parent with
   Global Privacy Control taps it. Which of the three are counted, which reach the seller, and why?

## Stage R8: local availability in recommendations (2026-12-14)

**Why recommendations need to know what is nearby**
A list of perfect books is little use if none can be had this week. Families on BookNearBuy came
to get a book, so a shelf that says "Borrow free · 1.4 km" turns a suggestion into a plan. The
other way round matters too: a parent who drives to a shop and finds the book gone stops trusting
every note we show, so only **fresh** stock counts here, stricter than the book page, which still
lists older offers with a warning.

**Boost, never filter**
Filtering to nearby books would make shelves short and repetitive in a city with few listings
(Nagpur has two fresh books for age 8 today) and would hide good books that are only online. A
gentle lift (at most 3 places, nothing removed) keeps the recommender's order and nudges what is
nearby. The rule is a pure function, tested like `rankOffers`.

**A live query instead of a precomputed table**
The playbook suggests a table of availability per 5 km grid cell, refreshed when offers change.
That is a second copy of the offers that can go stale, plus a job and a trigger to keep it right,
and grid cells blur distances. With a GiST index, "which of these 100 books has a fresh copy within
5 km" is one query of about 8 ms. Precomputing would win at much larger scale; until measurements
say so, the simpler design is the honest one.

**How do we know it helps? An experiment, not an offline score**
The R1 to R5 evaluation uses goodbooks-10k readers, who have no shops, so availability cannot be
scored offline. Instead R7's machinery runs `local-boost`: each page with a point is `off` or
`on` at random, and only two totals per day and variant are kept (shelf shown, book clicked).

**The feedback loop, and its risk**
"Directions" and "Go to seller" totals (N7) now feed popularity: a trip is the strongest sign a
family wanted a book. Loops can run away: books near many families get more trips, rise, and get
more trips. So a trip counts only 3 views, fades with a 14-day half-life, and the lift is capped.

**Decisions and trade-offs**
- Live PostGIS query (exact, fresh, 8 ms) against a precomputed table (faster at huge scale,
  staleness and upkeep).
- Show "On a shelf near you" with even one book (honest: "nothing nearby" would be false) against
  a 4-book minimum (looks fuller, hides real copies). "Borrow free nearby" keeps 4, to be a selection.
- Nearby shelves may repeat a book from another shelf (they answer "where", not "what") against
  strict one-shelf-per-book (would empty them, as the first test run showed).
- No availability feature in the ranker (cannot be trained offline) against adding one (it would
  learn nothing from goodbooks and might mislead).

**Questions you should be able to answer**
1. A shop's webhook confirmed a copy 58 hours ago. Why does the book page show it but the home
   page's "On a shelf near you" not? Which constant decides, and where is it shared?
2. A book is 20th on an interest list and on a shelf 500 m away. Can the lift put it on the
   visible shelf of 12? Why was the lift capped, and what would filtering do instead?
3. Why can't the goodbooks evaluation tell us whether R8 helps, and what exactly does the
   `local-boost` experiment count? What does it never record?

## Stage N8 feature 1: client addresses, limits and security headers (2026-12-14)

**Concepts**
- **Reverse proxies and X-Forwarded-For.** Behind a proxy, the TCP peer is the proxy, so every
  visitor looks like one address. The proxy adds the visitor's address to `X-Forwarded-For`,
  but anyone can send that header too. Believe it only from proxies you run (`trustProxy` with
  a list): Fastify walks the list from the right, skips trusted hops, and takes the first
  untrusted address as the client.
- **Keyed hashing (HMAC) for pseudonyms.** Hashing an IPv4 address alone hides nothing: there
  are only 4 billion, so all can be tried. An HMAC with a secret salt cannot be reversed without
  the salt; changing the salt daily and deleting it means old keys can never be linked back or
  linked to each other.
- **Content-Security-Policy with a nonce.** The page tells the browser which scripts may run:
  only those carrying a random value generated for this response. Injected markup has no nonce,
  so an XSS bug cannot run script. `'strict-dynamic'` lets trusted scripts load their own
  chunks without listing every file.
- **Defence in depth headers.** `nosniff` (no guessing file types), `frame-ancestors 'none'` /
  `X-Frame-Options` (no clickjacking), `Referrer-Policy` (our URLs can hold a PIN code),
  `Permissions-Policy` (no camera or microphone, location only for us), HSTS (HTTPS only).

**Decisions and trade-offs**
- One salt per day in Redis (limits hold across processes, keys unlinkable across days) against
  a salt per process (simpler, but limits would split per process and reset on every restart).
- Dedupe clicks per address and offer for an hour (a reload is not a second family) against
  counting every click (simplest, easily inflated) or a cookie (would identify a browser).
- A nonce CSP that makes every page dynamic (real XSS protection) against `'unsafe-inline'`
  scripts with static pages (faster pages, but the CSP would stop almost nothing).
- Inline styles allowed (Radix and Motion need style attributes; CSS cannot run script)
  against hashing every style (impractical for styles that change at runtime).

**Questions you should be able to answer**
1. A visitor sends `X-Forwarded-For: 1.2.3.4` straight to the API, and again through the
   website. Which address does `request.ip` hold in each case, and why?
2. Why is `sha256(ip)` not anonymous, and what exactly about our key makes it impossible to tell
   tomorrow which address today's key belonged to?
3. A bug lets a book title containing `<img src=x onerror=alert(1)>` reach the page unescaped.
   Which header stops the script, and which directive does the browser report?

## Stage N8 feature 2: feeds fetched from the checked address (2026-12-14)

**Concepts**
- **Time-of-check to time-of-use (TOCTOU).** A check is only as good as the gap between it and
  the action. Resolving a feed's name to check it, then letting the HTTP client resolve it again
  to connect, leaves a gap that someone controlling the DNS answers can use.
- **DNS rebinding.** A server answers a public address to the first question and a private one
  (`169.254.169.254`, `10.x`) to the next, with a very short TTL. Our worker would then read an
  internal service on the attacker's behalf (server-side request forgery).
- **Pinning by owning the lookup.** Node's sockets accept a `lookup` function. Doing the check
  inside it means one answer is resolved, checked and connected to, with nothing in between.
  A host written as an IP never calls `lookup`, so it is checked separately.

**Decisions and trade-offs**
- undici's own `fetch` and `Agent` from the package (one version, so `dispatcher` is supported)
  against Node's built-in `fetch` with a separately installed `Agent` (two copies of undici that
  may disagree).
- A connection pool per page (simple, nothing shared between feeds) against one shared pool (keeps
  connections alive between pages, but its lookup would have to serve every feed's rules).

**Questions you should be able to answer**
1. The feed `https://feeds.example.com` answers `93.184.216.34` the first time and `10.0.0.5` a
   second later. What did the old code connect to, and what does the new code do?
2. Why does `http://10.0.0.5/feed` need its own check, when every other address is checked in
   `lookup`?
3. The test uses a name that does not exist in real DNS. Why does the request reaching the test
   server prove that the connection used our checked answer?

## Stage N8 feature 3: one log format, request ids and tracing (2026-12-14)

**The problem**
A slow book page touched three processes: the website rendered, the API answered four fetches,
and sometimes a job ran later in the worker. Each wrote its own logs (Fastify's JSON, Nest's
coloured text), with nothing to say which lines belonged to the same visit.

**Concepts**
- *Structured logs.* One JSON object per line (`level`, `time`, `service`, `msg`, fields) can be
  searched and filtered by a log system; text lines can only be grepped. `PinoNestLogger` sends
  Nest's `Logger` calls through the same pino instance as Fastify's request logs.
- *Request id.* A name for one request, returned as `X-Request-Id`. A proxy may set one; we keep
  it only if it looks like an id (`REQUEST_ID_PATTERN`), so nobody can write arbitrary text into
  our logs through a header.
- *Trace, span, context.* A trace is one piece of work across processes; a span is one timed step
  in it (a page render, a SQL query, a job). The *context* (trace id + parent span id) travels in
  the W3C `traceparent` header between processes, and in Node.js through `AsyncLocalStorage`
  within one, so a span knows its parent without being passed around.
- *Instrumentation.* Libraries (http, pg, ioredis, undici) are patched to create spans. Patching
  must happen before the library is first imported: hence `node --import ./dist/tracing.js`,
  which also registers the ES-module loader hook (`import-in-the-middle`).
- *Propagation through a queue.* A job is not an HTTP request. `bullmq-otel` writes the context
  into the job when it is added and restores it when the worker picks it up.
- *Sampling.* `OTEL_TRACES_SAMPLER_ARG` keeps a share of new traces; `ParentBasedSampler` makes
  the API follow the website's decision, so a trace is never half kept.

**Decisions and trade-offs**
- OpenTelemetry, not a vendor SDK: any collector works (Jaeger locally, a hosted one later) with
  only an environment variable changed.
- The OpenTelemetry 3.x packages assembled by hand rather than the all-in-one `sdk-node`, which
  pulls in metrics, logs and gRPC exporters we do not use. Cost: about 40 lines of setup to own.
- Tracing off by default: tests and `pnpm dev` pay nothing; turning it on is one line in `.env`.
- Redaction in a span processor, not per instrumentation: one place that sees every span from
  every library, including Next.js's own, which copied full fetch URLs (with a child's search)
  into an attribute we would never have thought to configure. Found only by searching the
  exported spans; the processor now cleans URLs inside any text attribute.
- Next.js traces its fetches but does not send `traceparent`; the undici instrumentation adds it
  through Node's diagnostics channel instead of wrapping every `fetch` call in the website.
- JSON logs everywhere, also in development: less pleasant to read, but what you test locally
  is what runs in production. `pnpm dlx pino-pretty` turns them back into text.
- The website duplicates the 30-line redacting processor instead of importing `packages/server`
  (which would drag database code into the Next.js build). The rules themselves are shared.

**Questions to answer**
1. A family says the Matilda page was slow at 6 pm. Starting from the API's log line for that
   request, how do you find the website's render time and the SQL query that took longest?
2. Why must `tracing.js` be loaded with `--import` rather than imported at the top of `main.ts`,
   and what would silently happen if it were imported normally?
3. A new library adds `http.request.header.referer` to its spans. Does our redaction catch it?
   What would you change, and how would you test it?

## Stage N8 feature 4: load test and measured numbers (2026-12-14)

**Concepts**
- *Percentiles, not averages.* p95 is the time 95 of 100 answers beat; the slowest 5 are the
  families who give up. An average hides them. p99 shows how bad the tail gets.
- *Closed-loop load.* autocannon keeps N connections busy: each sends its next request when the
  last answer arrives. Raising N past what the server can do raises latency, not throughput;
  that knee (book details: about 820 a second here) is the capacity.
- *Cache hit vs miss.* A cache makes repeated work cheap, so a test that repeats inputs measures
  the cache. Each path that has a cache is measured both ways, with inputs the cache has never
  seen for the miss.
- *Connection pool.* `pg` keeps 10 connections by default. A request that makes three queries in
  a row holds one three times; with 50 requests in flight, most wait for a connection rather
  than for Postgres (each query ran in under half a millisecond).
- *Round trips.* Two independent queries sent with `Promise.all` cost one network wait, not two.

**Decisions and trade-offs**
- Targets written down before measuring, with the setup they hold for (one laptop, Docker), so
  the numbers can be compared after deployment (L1) instead of argued about.
- autocannon (a Node.js library) over k6: no extra runtime, scenarios written in the same
  language; it reports p97.5 but not p95, so the script times answers itself.
- Fixed book details by shaping the queries rather than adding a cache: a cache would be faster
  still, but a book hidden by an editor (adult content) must disappear at once, and caching it
  would need invalidation for a path already well inside its target.
- The pool size was left at 10: raising it moves the queue into Postgres, which has to share
  its CPU with the API on this laptop. Worth revisiting on a real server.
- The load test reads ISBNs with offers from the database (no public route lists them) and sends
  `Sec-GPC: 1` with redirects, so a load test never pollutes the click counts places see.

**Questions to answer**
1. Before the fix book details served about 650 a second at 20 and at 50 connections. What does a
   flat throughput with rising latency tell you, and where would you look first?
2. A second run of the uncached-search scenario came out four times faster than the first. What
   happened, and how do you make a "cache miss" test stay a miss?
3. Tracing every request cut throughput by about a quarter. What would you set in production,
   and what do you lose by sampling?
