import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedError, fetchFeedPage, isPrivateAddress } from '../src/sync/feed-client.js';
import { readFeedPage } from '../src/sync/feed-formats.js';

const MATILDA = '9780141365466';

describe('isPrivateAddress', () => {
  it('spots private, loopback, link-local and mapped addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '151.101.1.69', '2606:4700::6810:84e5']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });
});

describe('fetchFeedPage', () => {
  let server: Server;
  let base = '';
  const big = 'x'.repeat(4_096);
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/feed') {
        if (req.headers['if-none-match'] === '"v1"') return res.writeHead(304).end();
        res.writeHead(200, { 'content-type': 'application/json', etag: '"v1"' });
        return res.end(JSON.stringify({ offers: [], next: null }));
      }
      if (req.url === '/moved') return res.writeHead(302, { location: '/feed' }).end();
      if (req.url === '/broken') return res.writeHead(200).end('{not json');
      if (req.url === '/big') return res.writeHead(200).end(JSON.stringify({ big }));
      if (req.url === '/busy') return res.writeHead(503).end();
      return res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const options = { userAgent: 'test', timeoutMs: 5_000, maxBytes: 1_000, allowPrivate: true };
  const fails = async (promise: Promise<unknown>) => {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(FeedError);
    return error as FeedError;
  };

  it('reads JSON with its ETag, and answers not-modified when it matches', async () => {
    expect(await fetchFeedPage(`${base}/feed`, options)).toEqual({
      status: 'ok',
      body: { offers: [], next: null },
      etag: '"v1"',
    });
    expect(await fetchFeedPage(`${base}/feed`, { ...options, etag: '"v1"' })).toEqual({
      status: 'not-modified',
    });
  });

  it('refuses redirects, broken JSON and oversized bodies, without retrying', async () => {
    expect((await fails(fetchFeedPage(`${base}/moved`, options))).retryable).toBe(false);
    expect((await fails(fetchFeedPage(`${base}/broken`, options))).message).toMatch(/JSON/);
    expect((await fails(fetchFeedPage(`${base}/big`, options))).message).toMatch(/larger/);
    expect((await fails(fetchFeedPage(`${base}/missing`, options))).retryable).toBe(false);
  });

  it('retries a busy server', async () => {
    expect((await fails(fetchFeedPage(`${base}/busy`, options))).retryable).toBe(true);
  });

  it('refuses private addresses unless allowed, also behind a public-looking name', async () => {
    const strict = { ...options, allowPrivate: false };
    expect((await fails(fetchFeedPage(`${base}/feed`, strict))).message).toMatch(/private/);
    const rebinding = { ...strict, resolve: async () => ['93.184.216.34', '10.0.0.5'] };
    expect((await fails(fetchFeedPage('http://feeds.example.com/x', rebinding))).message).toMatch(
      /private/,
    );
    expect((await fails(fetchFeedPage('ftp://example.com/x', options))).message).toMatch(/http/);
  });

  it('connects to exactly the address it checked: one lookup, no second answer (N8)', async () => {
    const port = new URL(base).port;
    // A name that does not exist in real DNS: the connection can only reach the server through
    // our lookup, so this proves the socket uses the address we resolved and nothing else.
    let calls = 0;
    const pinned = { ...options, resolve: async () => (calls++, ['127.0.0.1']) };
    expect(await fetchFeedPage(`http://feeds.test.invalid:${port}/feed`, pinned)).toMatchObject({
      status: 'ok',
    });
    expect(calls).toBe(1);

    // The check happens inside the connection: a private answer there is refused, and the
    // name is asked once, so no later answer can differ from the one that was checked.
    let asked = 0;
    const strict = {
      ...options,
      allowPrivate: false,
      resolve: async () => (asked++, ['127.0.0.1']),
    };
    const error = await fails(fetchFeedPage(`http://feeds.test.invalid:${port}/feed`, strict));
    expect(error.message).toMatch(/private/);
    expect(error.retryable).toBe(false);
    expect(asked).toBe(1);
  });

  it('says a name that cannot be found is worth retrying', async () => {
    const missing = {
      ...options,
      resolve: async () => {
        throw new Error('ENOTFOUND');
      },
    };
    const error = await fails(fetchFeedPage('http://feeds.test.invalid/x', missing));
    expect(error.message).toMatch(/Could not find/);
    expect(error.retryable).toBe(true);
  });
});

describe('feed formats', () => {
  it('checks offers-feed items with the portal schema, item by item', () => {
    const page = readFeedPage('offers-feed', {
      offers: [
        { isbn: MATILDA, type: 'new', pricePaise: 29_900 },
        { isbn: MATILDA, type: 'rent', pricePaise: 3_000 },
      ],
      next: 'https://partner.example/feed?page=2',
    });
    expect(page.next).toBe('https://partner.example/feed?page=2');
    expect(page.items[0]).toEqual({ offer: expect.objectContaining({ pricePaise: 29_900 }) });
    expect(page.items[1]).toEqual({ error: expect.stringMatching(/rentalDays/), isbn: MATILDA });
  });

  it('turns library holdings into free borrow offers', () => {
    const page = readFeedPage('library-holdings', {
      holdings: [
        { isbn: MATILDA, copies: 3, available: 2, loanDays: 14 },
        { isbn: MATILDA, copies: 3, available: 0 },
        { isbn: 'x', copies: -1 },
      ],
      nextPage: null,
    });
    expect(page.items[0]).toEqual({
      offer: expect.objectContaining({
        type: 'borrow',
        pricePaise: 0,
        copies: 2,
        inStock: true,
        note: 'Loan for 14 days',
      }),
    });
    expect(page.items[1]).toEqual({ offer: expect.objectContaining({ inStock: false }) });
    expect(page.items[2]).toHaveProperty('error');
  });

  it('refuses a page that is not the format at all', () => {
    expect(() => readFeedPage('library-holdings', { offers: [] })).toThrow(FeedError);
  });
});
