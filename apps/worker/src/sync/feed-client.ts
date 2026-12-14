import { lookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch, type Response } from 'undici';

/** A problem reading a feed. `retryable` ones (network, 5xx, 429) are tried again later. */
export class FeedError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/**
 * Addresses inside a private network, this machine, or cloud metadata services. A feed URL is
 * typed in by a person; without this check it could make the worker read internal services
 * (server-side request forgery).
 */
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  PRIVATE.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  ['::1', 128],
  ['::', 128],
  ['fc00::', 7],
  ['fe80::', 10],
] as const) {
  PRIVATE.addSubnet(net, bits, 'ipv6');
}

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return PRIVATE.check(mapped, 'ipv4');
  const family = isIP(address);
  if (family === 4) return PRIVATE.check(address, 'ipv4');
  if (family === 6) return PRIVATE.check(address, 'ipv6');
  return true;
}

export interface FeedFetchOptions {
  etag?: string | null;
  userAgent: string;
  timeoutMs: number;
  maxBytes: number;
  /** Development only: the mock partners run on this machine. */
  allowPrivate: boolean;
  /** For tests: how a host name becomes addresses (used for the connection itself). */
  resolve?: (host: string) => Promise<string[]>;
}

export type FeedPage =
  { status: 'not-modified' } | { status: 'ok'; body: unknown; etag: string | null };

const resolveHost = async (host: string) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

const privateHost = (host: string) =>
  new FeedError(`${host} is a private address; feeds must be on the public internet`, false);

/**
 * How the connection finds the feed's address (N8). The name is resolved once, here, and every
 * address is checked before the socket connects to it. Checking first and letting the HTTP
 * client resolve again would leave a gap: a hostile DNS server can answer a public address to
 * the check and a private one to the connection (DNS rebinding).
 */
export function guardedLookup(
  resolve: (host: string) => Promise<string[]>,
  allowPrivate: boolean,
): LookupFunction {
  return (hostname, options, callback) => {
    const answer = callback as (
      error: Error | null,
      address?: string | { address: string; family: number }[],
      family?: number,
    ) => void;
    resolve(hostname)
      .catch(() => {
        throw new FeedError(`Could not find ${hostname}`, true);
      })
      .then((addresses) => {
        if (!addresses.length) throw new FeedError(`Could not find ${hostname}`, true);
        if (!allowPrivate && addresses.some(isPrivateAddress)) throw privateHost(hostname);
        const entries = addresses.map((address) => ({ address, family: isIP(address) }));
        const first = entries[0] as { address: string; family: number };
        if (options.all) answer(null, entries);
        else answer(null, first.address, first.family);
      })
      .catch((error: Error) => answer(error));
  };
}

/** A host written as an address never reaches `lookup`, so it is checked here. */
function checkLiteralHost(url: URL, options: FeedFetchOptions): void {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!options.allowPrivate && isIP(host) && isPrivateAddress(host)) throw privateHost(host);
}

/** The error behind undici's "fetch failed", when it is one of ours. */
const feedErrorIn = (error: unknown): FeedError | undefined => {
  for (let e = error; e instanceof Error; e = e.cause) if (e instanceof FeedError) return e;
  return undefined;
};

/** Reads the body, stopping as soon as it passes the limit (Content-Length can lie or be missing). */
async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FeedError(
        `The feed is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`,
        false,
      );
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** One page of a feed, as JSON. Redirects are refused: they could lead to a private address. */
export async function fetchFeedPage(rawUrl: string, options: FeedFetchOptions): Promise<FeedPage> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new FeedError('Feeds must use http or https', false);
  }
  checkLiteralHost(url, options);

  // One connection pool per page read, whose every connection goes through guardedLookup.
  const agent = new Agent({
    connect: { lookup: guardedLookup(options.resolve ?? resolveHost, options.allowPrivate) },
  });
  try {
    return await readPage(url, options, agent);
  } finally {
    await agent.close();
  }
}

async function readPage(url: URL, options: FeedFetchOptions, agent: Agent): Promise<FeedPage> {
  let response: Response;
  try {
    response = await fetch(url, {
      dispatcher: agent,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: {
        accept: 'application/json',
        'user-agent': options.userAgent,
        ...(options.etag ? { 'if-none-match': options.etag } : {}),
      },
    });
  } catch (error) {
    const ours = feedErrorIn(error);
    if (ours) throw ours;
    const reason = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    throw new FeedError(`Could not reach the feed: ${(reason as Error).message}`, true);
  }

  if (response.status === 304) return { status: 'not-modified' };
  if (response.status >= 300 && response.status < 400) {
    throw new FeedError(
      `The feed redirects (HTTP ${response.status}); use the final address`,
      false,
    );
  }
  if (!response.ok) {
    const retryable = response.status >= 500 || response.status === 429;
    throw new FeedError(`The feed answered HTTP ${response.status}`, retryable);
  }
  const text = await readLimited(response, options.maxBytes);
  try {
    return { status: 'ok', body: JSON.parse(text) as unknown, etag: response.headers.get('etag') };
  } catch {
    throw new FeedError('The feed is not valid JSON', false);
  }
}
