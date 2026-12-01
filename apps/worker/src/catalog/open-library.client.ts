import { z } from 'zod';

/** Thrown for answers worth retrying later (rate limit, server trouble), so BullMQ backs off. */
export class RetryableHttpError extends Error {}

export interface OpenLibraryConfig {
  baseUrl: string;
  coversUrl: string;
  userAgent: string;
  /** Minimum gap between two requests from this process. */
  minIntervalMs: number;
  timeoutMs?: number;
}

const languageRef = z.object({ key: z.string() });

export const searchDocSchema = z.object({
  key: z.string(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  author_name: z.array(z.string()).optional(),
  subject: z.array(z.string()).optional(),
  language: z.array(z.string()).optional(),
  first_publish_year: z.number().int().optional(),
  cover_i: z.number().int().optional(),
  readinglog_count: z.number().int().optional(),
  editions: z
    .object({
      docs: z.array(
        z.object({
          key: z.string(),
          title: z.string().optional(),
          isbn: z.array(z.string()).optional(),
          publisher: z.array(z.string()).optional(),
          publish_date: z.array(z.string()).optional(),
          language: z.array(z.string()).optional(),
          number_of_pages_median: z.number().int().optional(),
          cover_i: z.number().int().optional(),
        }),
      ),
    })
    .optional(),
});
export type SearchDoc = z.infer<typeof searchDocSchema>;

export const searchResponseSchema = z.object({
  numFound: z.number().int(),
  docs: z.array(searchDocSchema),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

export const editionRecordSchema = z.object({
  key: z.string(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  publishers: z.array(z.string()).optional(),
  publish_date: z.string().optional(),
  number_of_pages: z.number().int().optional(),
  physical_format: z.string().optional(),
  languages: z.array(languageRef).optional(),
  covers: z.array(z.number().int()).optional(),
  isbn_13: z.array(z.string()).optional(),
  isbn_10: z.array(z.string()).optional(),
  works: z.array(z.object({ key: z.string() })).optional(),
});
export type EditionRecord = z.infer<typeof editionRecordSchema>;

export const workRecordSchema = z.object({
  key: z.string(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  subjects: z.array(z.string()).optional(),
  covers: z.array(z.number().int()).optional(),
  first_publish_date: z.string().optional(),
  authors: z.array(z.object({ author: z.object({ key: z.string() }).optional() })).optional(),
});
export type WorkRecord = z.infer<typeof workRecordSchema>;

const authorRecordSchema = z.object({
  name: z.string().optional(),
  personal_name: z.string().optional(),
});

/** Fields we ask the search API for: one call returns the work and its best edition. */
export const SEARCH_FIELDS = [
  'key',
  'title',
  'subtitle',
  'author_name',
  'subject',
  'language',
  'first_publish_year',
  'cover_i',
  'readinglog_count',
  'editions',
  'editions.key',
  'editions.title',
  'editions.isbn',
  'editions.publisher',
  'editions.publish_date',
  'editions.language',
  'editions.cover_i',
].join(',');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Talks to Open Library politely: every request names our app in the User-Agent and waits its
 * turn, so this process never sends more than one request per `minIntervalMs`.
 * (With several worker processes, the limit would have to live in Redis instead.)
 */
export class OpenLibraryClient {
  private nextSlot = 0;

  constructor(private readonly config: OpenLibraryConfig) {}

  search(
    query: string,
    page: number,
    sort?: string,
    limit = 100,
  ): Promise<{ raw: unknown; parsed: SearchResponse }> {
    const params = new URLSearchParams({
      q: query,
      page: String(page),
      limit: String(limit),
      fields: SEARCH_FIELDS,
    });
    if (sort) params.set('sort', sort);
    // Prefer an English edition as the "best edition" when a work has one.
    params.set('lang', 'en');
    return this.getJson(`/search.json?${params}`, searchResponseSchema);
  }

  /** Null when Open Library has no edition with this ISBN. */
  async edition(isbn13: string): Promise<{ raw: unknown; parsed: EditionRecord } | null> {
    return this.getJson(`/isbn/${isbn13}.json`, editionRecordSchema, { allowNotFound: true });
  }

  async work(key: string): Promise<{ raw: unknown; parsed: WorkRecord }> {
    return this.getJson(`${key}.json`, workRecordSchema);
  }

  async authorName(key: string): Promise<string | null> {
    const result = await this.getJson(`${key}.json`, authorRecordSchema, { allowNotFound: true });
    return result?.parsed.name ?? result?.parsed.personal_name ?? null;
  }

  coverUrl(coverId: number): string {
    // default=false makes a missing cover a 404 instead of a blank placeholder image.
    return `${this.config.coversUrl}/b/id/${coverId}-L.jpg?default=false`;
  }

  /** Downloads an image; null when the source has none (404). */
  async image(url: string): Promise<Buffer | null> {
    const response = await this.request(url);
    if (response.status === 404) return null;
    await this.assertOk(response, url);
    return Buffer.from(await response.arrayBuffer());
  }

  private async getJson<T>(
    path: string,
    schema: z.ZodType<T>,
    options: { allowNotFound: true },
  ): Promise<{ raw: unknown; parsed: T } | null>;
  private async getJson<T>(
    path: string,
    schema: z.ZodType<T>,
  ): Promise<{ raw: unknown; parsed: T }>;
  private async getJson<T>(
    path: string,
    schema: z.ZodType<T>,
    options?: { allowNotFound: boolean },
  ) {
    const url = `${this.config.baseUrl}${path}`;
    const response = await this.request(url);
    if (response.status === 404 && options?.allowNotFound) return null;
    await this.assertOk(response, url);
    const raw: unknown = await response.json();
    // Outside data is checked before use, like any other input.
    return { raw, parsed: schema.parse(raw) };
  }

  private async request(url: string): Promise<Response> {
    await this.waitForSlot();
    try {
      return await fetch(url, {
        headers: { 'User-Agent': this.config.userAgent, Accept: 'application/json, image/*' },
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 20_000),
        redirect: 'follow',
      });
    } catch (error) {
      throw new RetryableHttpError(`Request failed for ${url}: ${(error as Error).message}`);
    }
  }

  private async assertOk(response: Response, url: string): Promise<void> {
    if (response.ok) return;
    const message = `Open Library answered ${response.status} for ${url}`;
    if (response.status === 429 || response.status >= 500) throw new RetryableHttpError(message);
    throw new Error(message);
  }

  private async waitForSlot(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.config.minIntervalMs;
    if (slot > now) await sleep(slot - now);
  }
}
