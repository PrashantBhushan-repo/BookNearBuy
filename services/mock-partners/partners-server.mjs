#!/usr/bin/env node
/**
 * Fictional partners whose feeds the worker pulls on a schedule (N5). All names are made up.
 *
 *   pnpm mock:partners            (listens on http://127.0.0.1:4010, or MOCK_PARTNERS_PORT)
 *
 *   /library/holdings          a library catalogue in two pages: copies and loan days
 *   /seller/offers.json        "Paper Kite Books Online": new and used copies, prices in paise
 *   /rentals/offers.json       "Shelf Swap Rentals": books to rent for a few weeks
 *
 * The seller gives each book a page on its own site (N7: "Go to seller" opens it); the rental
 * service does not, so families go to its home page. The sites are made up (.example).
 *
 * Prices and copies move with the hour of day, so a sync in a new hour has something to update.
 * Every answer carries an ETag; sending it back in If-None-Match gets 304 Not Modified.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_PARTNERS_PORT ?? 4010);
const HOST = '127.0.0.1';

/** Children's books from the seed catalogue. */
const BOOKS = [
  { isbn: '9780141365466', price: 299 }, // Matilda
  { isbn: '9780810994553', price: 350 }, // Diary of a Wimpy Kid
  { isbn: '9780141326191', price: 250 }, // Charlie and the Chocolate Factory
  { isbn: '9781408855652', price: 499 }, // Harry Potter and the Philosopher's Stone
  { isbn: '9780439691468', price: 399 }, // Geronimo Stilton: Field Trip to Niagara Falls
  { isbn: '9780670910755', price: 450 }, // Ruskin Bond's treasury of stories for children
  { isbn: '9788184779981', price: 325 }, // Captain Underpants
  { isbn: '9789350570050', price: 95 }, // Panchatantra (Bhaag 3)
];

const hour = () => new Date().getUTCHours();
/** A small change that depends on the hour: the same all hour, different the next. */
const wobble = (i) => ((hour() + i * 7) % 5) - 2;

function holdingsPage(page, base) {
  const all = BOOKS.map((b, i) => ({
    isbn: b.isbn,
    copies: 3,
    available: Math.max(0, 1 + wobble(i)),
    loanDays: 14,
  }));
  const half = Math.ceil(all.length / 2);
  return page === 1
    ? { holdings: all.slice(0, half), nextPage: `${base}/library/holdings?page=2` }
    : { holdings: all.slice(half), nextPage: null };
}

function sellerFeed() {
  const offers = BOOKS.flatMap((b, i) => [
    {
      isbn: b.isbn,
      type: 'new',
      pricePaise: (b.price - 10 * Math.max(0, wobble(i))) * 100,
      inStock: wobble(i) !== -2,
      note: 'Ships in 2 to 4 days',
      url: `https://paperkite.example/books/${b.isbn}`,
    },
    ...(i % 3 === 0
      ? [
          {
            isbn: b.isbn,
            type: 'used',
            pricePaise: Math.round(b.price * 0.45) * 100,
            condition: 'good',
            url: `https://paperkite.example/books/${b.isbn}?used=1`,
          },
        ]
      : []),
  ]);
  return { offers, next: null };
}

function rentalFeed() {
  return {
    offers: BOOKS.slice(0, 5).map((b, i) => ({
      isbn: b.isbn,
      type: 'rent',
      pricePaise: (39 + 10 * (i % 3)) * 100,
      rentalDays: 21,
      depositPaise: b.price * 100,
      inStock: true,
    })),
    next: null,
  };
}

function send(request, response, body) {
  const text = JSON.stringify(body);
  const etag = `"${createHash('sha1').update(text).digest('base64url')}"`;
  if (request.headers['if-none-match'] === etag) {
    response.writeHead(304, { etag });
    response.end();
    return 304;
  }
  response.writeHead(200, { 'content-type': 'application/json', etag });
  response.end(text);
  return 200;
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? `${HOST}:${PORT}`}`);
  const base = url.origin;
  let status = 404;
  if (request.method !== 'GET') {
    response.writeHead(405).end();
    status = 405;
  } else if (url.pathname === '/library/holdings') {
    status = send(
      request,
      response,
      holdingsPage(url.searchParams.get('page') === '2' ? 2 : 1, base),
    );
  } else if (url.pathname === '/seller/offers.json') {
    status = send(request, response, sellerFeed());
  } else if (url.pathname === '/rentals/offers.json') {
    status = send(request, response, rentalFeed());
  } else {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ message: 'Not found' }));
  }
  console.log(
    `${new Date().toISOString()} ${request.method} ${url.pathname}${url.search} ${status}`,
  );
});

server.listen(PORT, HOST, () => {
  console.log(`Mock partners on http://${HOST}:${PORT}`);
  console.log(`  library  http://${HOST}:${PORT}/library/holdings`);
  console.log(`  seller   http://${HOST}:${PORT}/seller/offers.json`);
  console.log(`  rentals  http://${HOST}:${PORT}/rentals/offers.json`);
});
