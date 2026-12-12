import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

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
  /** For tests: how a host name becomes addresses. */
  resolve?: (host: string) => Promise<string[]>;
}

export type FeedPage =
  { status: 'not-modified' } | { status: 'ok'; body: unknown; etag: string | null };

const resolveHost = async (host: string) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

async function checkHost(url: URL, options: FeedFetchOptions): Promise<void> {
  if (options.allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await (options.resolve ?? resolveHost)(host);
  } catch {
    throw new FeedError(`Could not find ${host}`, true);
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) {
    throw new FeedError(
      `${host} is a private address; feeds must be on the public internet`,
      false,
    );
  }
}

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
  await checkHost(url, options);

  let response: Response;
  try {
    response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: {
        accept: 'application/json',
        'user-agent': options.userAgent,
        ...(options.etag ? { 'if-none-match': options.etag } : {}),
      },
    });
  } catch (error) {
    throw new FeedError(`Could not reach the feed: ${(error as Error).message}`, true);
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
