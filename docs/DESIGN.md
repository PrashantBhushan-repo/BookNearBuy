# BookNearBuy design rules

Read this before touching any UI. The live reference is `/design` in the web app: every
component in both themes, built from the same code the pages use.

## Who we design for
Children aged 6 to 14, and the parents and teachers who search for them. A parent at a bus stop
on a phone should be able to answer three questions in seconds: **Is it suitable for my child's
age? Is there a copy near me? What is the cheapest way to get it?**

- The reading age sits next to the title on every book page and search row ("Ages 7 to 11").
- Nearest and cheapest are always visible without opening anything.
- Most use is on phones, often on slow networks. Design phone first, then widen.

## Direction: "The Reading Room"
A well-kept school or town library: warm paper, dark ink, a green library stamp, index cards.
Calm and trustworthy for parents, without being childish. Warmth for children comes from the
book covers and the words, not from cartoon decoration.

## Colour
Tokens live in `packages/ui/src/styles/tokens.css`. Each one holds a light ("Reading room") and a
dark ("Night reading") value. Tailwind's default palette is removed, so only these names compile.

| Token | Use it for |
|---|---|
| `paper`, `card`, `sunk` | Page background; index cards, menus, dialogs; inputs and skeletons |
| `ink`, `ink-soft` | Main text; secondary text (still passes AA) |
| `rule`, `rule-strong` | Decorative hairlines; borders of controls (3:1) |
| `accent` (library green) | The one accent: primary buttons, links (`accent-ink`), "borrow" |
| `sale` (vermilion) | Best price and real alerts only. Never decoration |
| `stale-ink`, `stale-wash` (amber) | Prices or stock that may be out of date |

Rules:
- One accent. If something new needs attention, use weight or position, not a new colour.
- Colour is never the only signal. Badges pair an icon with a word; the best price also says
  "Cheapest to own".
- `test/contrast.test.ts` reads the token file and fails if any text or control pair drops
  below WCAG AA in either theme. Change a colour, run the test.

## Type
| Role | Font | Notes |
|---|---|---|
| Display (`font-display`) | Fraunces, Noto Serif Devanagari | Titles, book names, shelf headings |
| Text (`font-sans`) | IBM Plex Sans, Noto Sans Devanagari | Everything else |
| Numbers (`font-mono`) | IBM Plex Mono | ISBNs only |

- Scale: 12, 14, 16, 20, 28, 40, 56 px (`text-xs` to `text-3xl`). No sizes in between.
- Reading text is 16 px. 14 px is for secondary lines (authors, edition details), 12 px for
  labels only. Young readers and older parents both need the size.
- Prices, distances and counts use `.tabular` so they line up.
- `.label-caps` for small uppercase labels (BORROW, WITHIN 2 KM). Never for sentences.
- Fonts are self-hosted from npm. Devanagari files load only when the page has Hindi text.

## Layout
- One page column: `CONTAINER` in `apps/web/lib/layout.ts` (max 72 rem, side gutters).
- Left-aligned. Do not centre whole pages; centre only short empty states.
- Group things with hairline rules and space, not boxes inside boxes.
- No identical card grids. Books sit on **shelves** (a horizontal row you can scroll with the
  keyboard). Offers are **index cards** in a list, grouped by distance band.
- Nothing may scroll sideways at 360 px. The e2e tests check every page.

## Shape, depth and motion
- Radii: 2, 3 or 5 px, or fully round for pills. `rounded-2xl` does not exist on purpose.
- Two shadows only: `shadow-lift` (a book cover, a raised card) and `shadow-overlay` (dialogs,
  menus). Most things have no shadow.
- Paper grain (`.paper-grain`) on large surfaces only, never on cards.
- Motion is 150 to 250 ms with one easing curve (`ease-settle`), used to show where something
  came from (a sheet sliding in, a toast rising). No decorative animation. Everything respects
  `prefers-reduced-motion`.

## Components (`packages/ui`)
| Component | Use |
|---|---|
| `Button` | `primary` for the one main action on a screen, `secondary`, `quiet` for low-key actions |
| `SearchField` | The main search box; `/` focuses it from anywhere |
| `BookCover` | Real cover when we store one; otherwise a typographic cover from 8 palettes and 3 layouts, the same every time for the same book |
| `BookShelf`, `ShelfBook` | A titled row of books with one line saying why they are there |
| `ProviderCard` | One offer: provider, type, price, distance or delivery, freshness, action |
| `Badge` | Offer type (Borrow, New, Used, Rent) or Stale, always icon plus word |
| `PriceTag`, `DistanceTag`, `FreshnessTag` | Formatted ₹, km and minutes, and how old the data is |
| `Tabs`, `Select`, `Menu`, `Dialog`, `Toast`, `TextField`, `CheckboxField` | Radix-based controls, keyboard and screen-reader ready |
| `NavTabs` | Tabs that are links (each its own address, drawn on the server): the home page's child and age switchers |
| `EmptyState`, `ErrorState`, `Skeleton` | Loading, nothing found, and failure |

Reuse these. If a screen needs something new, add it to `packages/ui` with a test and a
specimen on `/design`, rather than styling it inside a page.

## Data honesty
- Every price and stock line shows how fresh it is. Past the provider's limit it turns amber and
  says so. Never show stale stock as available.
- Library loans count as the cheapest way to read; "Cheapest to own" compares buying options,
  delivery included.
- Anything built on invented data carries the `SampleNote` label.
- No hotlinked covers. Covers come from our own storage (F3).

## Writing
Write for a parent, readable by a 10-year-old.
- Plain, specific words: "2 copies on the shelf at Sitabuldi, 1.4 km away", not "Available nearby".
- Say why a shelf exists: "Short chapters and big type, for children just starting to read on
  their own."
- Indian English and Indian units: ₹299, km, PIN code, Class 5, CBSE.
- Ages as "Ages 7 to 11"; prices as "₹49 for 14 days".
- Sentence case for headings and buttons. Buttons say what happens: "Directions", "Go to seller".
- Never: generic hero copy ("Discover your next great read"), exclamation marks, emoji, lorem
  ipsum, or anything that pushes a child to buy.

## Accessibility
- WCAG 2.1 AA in both themes. Playwright runs axe on every page, on phone and desktop.
- Every control is reachable by keyboard, with a visible green focus ring.
- Touch targets at least 40 px on phones. The `sm` button is 40 px on phones and shrinks to
  32 px from 640 px wide, where a mouse is likely.
- Hindi titles and authors carry `lang="hi"` (from the book's language, not guessed from the
  script: Marathi uses the same letters), so screen readers pronounce them correctly.
- Windows high-contrast mode works (decoration switches off).

## Never
Purple or blue-to-pink gradients, glassmorphism, emoji as icons, stock illustrations, cartoon
mascots, rounded-2xl with big soft shadows, identical card grids, centred-everything layouts,
lorem ipsum.

## How to check your change
1. Open `/design` in both themes and at phone width.
2. `pnpm --filter ./packages/ui test` (includes the contrast test).
3. `pnpm --filter ./apps/web build`, then `pnpm --filter ./apps/web e2e` (axe, sideways scroll,
   console errors; screenshots land in `apps/web/e2e/screenshots/`).
