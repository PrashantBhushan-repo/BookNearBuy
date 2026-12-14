/**
 * What logs and traces may say about a request (N8). A URL's query string carries a child's search
 * and a family's location, a PIN code path names where they live, and an address says who they
 * are; none of it may leave the process in a log line or a trace.
 */

/** A path with no query string or fragment, and any PIN code replaced by `:pincode`. */
export function loggablePath(url: string): string {
  return (url.split(/[?#]/)[0] ?? '').replace(/(\/locations\/pincode\/)[^/]+/, '$1:pincode');
}

/** A full URL kept to its origin and loggable path; anything unparseable is reduced to a path. */
export function loggableUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${loggablePath(parsed.pathname)}`;
  } catch {
    return loggablePath(url);
  }
}

/** Span attributes that hold someone's network address or browser: dropped from every span. */
export const DROPPED_SPAN_ATTRIBUTES: readonly string[] = [
  'client.address',
  'client.port',
  'http.client_ip',
  'net.peer.ip',
  'net.sock.peer.addr',
  'network.peer.address',
  'user_agent.original',
  'http.user_agent',
  'url.query',
];

/** Span attributes that hold a URL or path: kept, without the query string or a PIN code. */
const URL_ATTRIBUTES = new Set(['url.full', 'http.url', 'next.url']);
const PATH_ATTRIBUTES = new Set(['url.path', 'http.target', 'next.route']);

/** Copies span attributes with every address, query string and PIN code taken out. */
export function redactSpanAttributes<T>(attributes: Record<string, T>): Record<string, T | string> {
  const clean: Record<string, T | string> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (DROPPED_SPAN_ATTRIBUTES.includes(key)) continue;
    if (typeof value === 'string' && URL_ATTRIBUTES.has(key)) clean[key] = loggableUrl(value);
    else if (typeof value === 'string' && PATH_ATTRIBUTES.has(key))
      clean[key] = loggablePath(value);
    // Any other text may quote a URL (Next.js copies its span names into `next.span_name`).
    else if (typeof value === 'string') clean[key] = redactUrlsIn(value);
    else clean[key] = value;
  }
  return clean;
}

/**
 * Text with every URL in it cut down the same way: Next.js names its fetch spans
 * `fetch GET http://api/v1/search?q=…`.
 */
export function redactUrlsIn(text: string): string {
  return text.replace(/\bhttps?:\/\/\S+/g, (url) => loggableUrl(url));
}

/** A span name, cleaned like any other text. */
export const redactSpanName = redactUrlsIn;

/** Request ids we accept from a proxy in front of the API; anything else gets a fresh one. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
