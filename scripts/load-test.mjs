#!/usr/bin/env node
/**
 * Load test (N8): measures p50/p95/p99 for the paths a family hits most, against a running API
 * and a built website, and checks each against its target.
 *
 *   pnpm load-test                       all scenarios, 20 s each, 20 connections
 *   pnpm load-test --only search-cold    one scenario
 *   pnpm load-test --duration 60 --connections 50
 *
 * Inputs are real: books, ISBNs and offers are read from the API first. Redirects are sent with
 * `Sec-GPC: 1`, so the load is never counted as families' clicks. Exits 1 if a target is missed.
 */
import { createRequire } from 'node:module';
import autocannon from 'autocannon';

// pg lives in packages/server; this script only reads.
const pg = createRequire(new URL('../packages/server/package.json', import.meta.url))('pg');

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((part) => part.trim().split(/\s+/))
    .map(([key, value]) => [key, value ?? 'true']),
);
const API = args.api ?? 'http://127.0.0.1:3001';
const WEB = args.web ?? 'http://127.0.0.1:3100';
const DURATION = Number(args.duration ?? 20);
const CONNECTIONS = Number(args.connections ?? 20);
/** Dhantoli, Nagpur: the seed data's busiest area. Jittered so no two families share a point. */
const NEAR = { lat: 21.1346, lng: 79.0823 };

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

/** Real inputs, read from the API once before the load starts. */
async function loadInputs() {
  const books = [];
  for (let page = 1; page <= 4; page += 1) {
    const { books: batch } = await getJson(`${API}/api/v1/books?page=${page}&pageSize=50`);
    books.push(...batch);
  }
  const isbns = [];
  for (const book of books.slice(0, 80)) {
    const detail = await getJson(`${API}/api/v1/books/${book.slug}`);
    for (const edition of detail.editions ?? []) if (edition.isbn13) isbns.push(edition.isbn13);
  }
  // No public route lists which editions have offers, so those are read from the database.
  const withOffers = await editionsWithOffers();
  const offerIds = [];
  for (const isbn of withOffers) {
    offerIds.push(...collectOfferIds(await getJson(`${API}/api/v1/editions/${isbn}/offers`)));
  }
  // Half the compare requests are for editions with offers, as a family would mostly open those.
  const compareIsbns = withOffers.length
    ? [...isbns.slice(0, withOffers.length * 4), ...Array(4).fill(withOffers).flat()]
    : isbns;
  return { books, isbns: compareIsbns, withOffers, offerIds };
}

async function editionsWithOffers() {
  if (!process.env.DATABASE_URL) return [];
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(
      'select distinct e.isbn13 from offers o join editions e on e.id = o.edition_id where o.in_stock',
    );
    return rows.map((row) => row.isbn13);
  } finally {
    await client.end();
  }
}

/** Every `{ id, pricePaise }` object in a compare answer. */
function collectOfferIds(value, found = []) {
  if (Array.isArray(value)) value.forEach((item) => collectOfferIds(item, found));
  else if (value && typeof value === 'object') {
    if (typeof value.id === 'string' && 'pricePaise' in value) found.push(value.id);
    else Object.values(value).forEach((item) => collectOfferIds(item, found));
  }
  return found;
}

/**
 * Queries the cache has not seen: three random words from real titles (about 10^8 combinations
 * from this catalogue), so each run misses even after earlier runs. A first version used
 * misspellings: it ran dry at 1,100 a second, and a second run found them all cached.
 */
function uncachedQueries(titles) {
  const words = [
    ...new Set(
      titles.flatMap((title) =>
        title
          .toLowerCase()
          .replace(/[^a-z ]/g, ' ')
          .split(' '),
      ),
    ),
  ].filter((word) => word.length > 2);
  const pick = () => words[Math.floor(Math.random() * words.length)];
  return () => `${pick()} ${pick()} ${pick()}`;
}

function rotate(items) {
  let index = 0;
  return () => items[index++ % items.length];
}

function jitteredPoint() {
  const shift = () => (Math.random() - 0.5) * 0.04;
  return `lat=${(NEAR.lat + shift()).toFixed(4)}&lng=${(NEAR.lng + shift()).toFixed(4)}`;
}

function scenarios({ books, isbns, offerIds }) {
  const titles = books.map((book) => book.title);
  const warmQueries = rotate(
    titles.slice(0, 20).map((title) => title.split(' ').slice(0, 2).join(' ')),
  );
  const coldQuery = uncachedQueries(titles);
  const slugs = rotate(books.map((book) => book.slug));
  const nextIsbn = rotate(isbns);
  const nextOffer = rotate(offerIds);
  return [
    {
      name: 'search-warm',
      label: 'Search, repeated queries (cache)',
      target: 50,
      base: API,
      path: () => `/api/v1/search?q=${encodeURIComponent(warmQueries())}`,
    },
    {
      name: 'search-cold',
      label: 'Search, new queries (database)',
      target: 200,
      base: API,
      path: () => `/api/v1/search?q=${encodeURIComponent(coldQuery())}`,
    },
    {
      name: 'book-api',
      label: 'Book details (API)',
      target: 100,
      base: API,
      path: () => `/api/v1/books/${slugs()}`,
    },
    {
      name: 'compare',
      label: 'Compare offers near a family (API)',
      target: 100,
      base: API,
      path: () => `/api/v1/editions/${nextIsbn()}/offers?${jitteredPoint()}`,
    },
    {
      name: 'redirect',
      label: 'Redirect to a seller or directions (API)',
      target: 50,
      base: API,
      expect: 302,
      headers: { 'sec-gpc': '1' },
      skip: offerIds.length === 0 && 'no live offers in this database',
      path: () => `/api/v1/r/${nextOffer()}`,
    },
    {
      name: 'book-page',
      label: 'Book page, rendered by the website',
      target: 800,
      base: WEB,
      path: () => `/books/${slugs()}?pin=440012`,
    },
  ];
}

function percentile(sorted, share) {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
}

/** Runs one scenario; times every answer itself, since autocannon reports p97.5 but not p95. */
async function run(scenario) {
  const times = [];
  let wrong = 0;
  const result = await autocannon({
    url: scenario.base,
    connections: CONNECTIONS,
    duration: DURATION,
    headers: scenario.headers ?? {},
    requests: [{ setupRequest: (request) => ({ ...request, path: scenario.path() }) }],
    setupClient: (client) => {
      client.on('response', (statusCode, _bytes, responseTime) => {
        times.push(responseTime);
        if (statusCode !== (scenario.expect ?? 200)) wrong += 1;
      });
    },
  });
  times.sort((a, b) => a - b);
  const p95 = percentile(times, 0.95);
  return {
    name: scenario.name,
    label: scenario.label,
    requests: times.length,
    perSecond: Math.round(times.length / DURATION),
    p50: percentile(times, 0.5),
    p95,
    p99: percentile(times, 0.99),
    errors: result.errors + result.timeouts + wrong,
    target: scenario.target,
    pass: p95 <= scenario.target && result.errors + result.timeouts + wrong === 0,
  };
}

const format = (ms) => (Number.isNaN(ms) ? '-' : `${ms.toFixed(1)} ms`);

const inputs = await loadInputs();
console.log(
  `Inputs: ${inputs.books.length} books, ${inputs.isbns.length} ISBNs ` +
    `(${inputs.withOffers.length} with offers), ${inputs.offerIds.length} offers. ` +
    `${CONNECTIONS} connections, ${DURATION} s each.\n`,
);

const rows = [];
for (const scenario of scenarios(inputs)) {
  if (args.only && args.only !== scenario.name) continue;
  if (scenario.skip) {
    console.log(`${scenario.name}: skipped (${scenario.skip})`);
    continue;
  }
  process.stdout.write(`${scenario.name} ... `);
  const row = await run(scenario);
  console.log(`p95 ${format(row.p95)} (target ${row.target} ms) ${row.pass ? 'ok' : 'MISSED'}`);
  rows.push(row);
}

console.log('\n| Path | Requests | Per second | p50 | p95 | p99 | Errors | Target p95 | |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const row of rows) {
  console.log(
    `| ${row.label} | ${row.requests} | ${row.perSecond} | ${format(row.p50)} | ${format(row.p95)} | ` +
      `${format(row.p99)} | ${row.errors} | ${row.target} ms | ${row.pass ? 'met' : 'missed'} |`,
  );
}
process.exitCode = rows.every((row) => row.pass) ? 0 : 1;
