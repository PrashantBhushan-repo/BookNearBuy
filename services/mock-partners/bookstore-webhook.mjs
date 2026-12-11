#!/usr/bin/env node
/**
 * A fictional bookshop's billing system sending stock changes to BookNearBuy (N4).
 * It signs messages exactly as docs/WEBHOOKS.md describes, using only Node's own crypto, the way
 * a partner who has never seen our code would.
 *
 *   pnpm mock:bookstore --url <webhook address> --secret <whsec_...>
 *
 * Copy both from the shop portal (/provider, "Connect your shop's system"). It sends four
 * messages: a price update, the same message again (a duplicate), an older one that arrives
 * late, and one with a wrong signature. Prints what BookNearBuy answered to each.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    secret: { type: 'string' },
  },
});
if (!values.url || !values.secret) {
  console.error('Usage: pnpm mock:bookstore --url <webhook address> --secret <whsec_...>');
  process.exit(2);
}

/** Children's books from the seed catalogue, with a believable shop price in paise. */
const STOCK = [
  { isbn: '9780141365466', title: 'Matilda', pricePaise: 29_900 },
  { isbn: '9780810994553', title: 'Diary of a Wimpy Kid', pricePaise: 35_000 },
  { isbn: '9789350570050', title: 'Panchatantra (Bhaag 3)', pricePaise: 9_500 },
];

const sign = (secret, timestamp, body) =>
  `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

async function send(label, message, { secret = values.secret } = {}) {
  const body = JSON.stringify(message);
  const timestamp = Math.floor(Date.now() / 1000);
  const response = await fetch(values.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-bnb-timestamp': String(timestamp),
      'x-bnb-signature': sign(secret, timestamp, body),
    },
    body,
  });
  const answer = await response.text();
  console.log(`${label.padEnd(26)} ${response.status} ${answer}`);
}

const now = Date.now();
// A small random change, so each run is a real update.
const offers = STOCK.map(({ isbn, pricePaise }) => ({
  isbn,
  type: 'new',
  pricePaise: pricePaise + 100 * Math.floor(Math.random() * 5),
  copies: 1 + Math.floor(Math.random() * 6),
  inStock: true,
}));
const update = {
  eventId: `stock-${randomUUID()}`,
  event: 'offers.updated',
  occurredAt: new Date(now).toISOString(),
  offers,
};

await send('1. price update', update);
await send('2. same message again', update);
await send('3. older, arriving late', {
  eventId: `stock-${randomUUID()}`,
  event: 'offers.updated',
  occurredAt: new Date(now - 10 * 60 * 1000).toISOString(),
  offers: [{ ...offers[0], pricePaise: 1_000 }],
});
await send('4. wrong signature', update, { secret: 'whsec_not-the-real-one' });
console.log('\nOpen the shop portal to see what was saved: the late message changes nothing.');
