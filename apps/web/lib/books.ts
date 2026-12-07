/**
 * Reads books for the pages: from the API when it has them, otherwise from the sample data
 * (the sample books still carry the preview shops and prices until the Near Buy stages).
 * Runs on the server only; the browser never calls the API directly.
 */
import 'server-only';
import {
  bookDetailSchema,
  bookListResponseSchema,
  relatedBooksResponseSchema,
  languageName,
  searchResponseSchema,
  type BookDetail,
  type BookListQuery,
  type BookSummary,
  type Cover,
  type SearchResponse,
} from '@booknearbuy/shared';
import type { z } from 'zod';
import { getWork } from './catalogue';
import type { SampleWork } from '../fixtures/sample-data';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3001';

/** A failed or slow API must not break the page: callers get null and fall back. */
async function fetchJson<T>(
  path: string,
  schema: z.ZodType<T>,
  cache: { revalidate: number } = { revalidate: 300 },
): Promise<T | null> {
  try {
    const response = await fetch(`${API_URL}/api/v1${path}`, {
      // Catalogue data changes slowly; by default reuse an answer for five minutes.
      next: cache,
      signal: AbortSignal.timeout(3_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`API answered ${response.status}`);
    return schema.parse(await response.json());
  } catch (error) {
    console.warn(`Catalogue API unavailable for ${path}: ${(error as Error).message}`);
    return null;
  }
}

export async function listShelfBooks(
  query: Partial<Omit<BookListQuery, 'limit'>> & { limit?: number },
): Promise<BookSummary[] | null> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const result = await fetchJson(`/books?${params}`, bookListResponseSchema);
  return result?.books ?? null;
}

// ---------------------------------------------------------------------------------------------
// One shape for the book page, whether the book is real or sample

export interface EditionView {
  /** Used in ?isbn=: the ISBN-13, or the edition id when there is no ISBN. */
  key: string;
  isbn13: string | null;
  label: string;
  publisher: string | null;
  year: number | null;
  pages: number | null;
  format: string | null;
  language: string;
  cover: Cover | null;
}

export interface BookView {
  /** Set for catalogue books (not for sample books): used for anonymous counts. */
  id?: string;
  slug: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  lang?: string;
  ageFrom: number;
  ageTo: number;
  subjects: string[];
  schoolClass: number | null;
  editions: EditionView[];
  origin: { name: string; url: string | null; fetchedAt: Date | null; sample: boolean };
  /** Id of the sample work whose preview offers to show, if any. */
  sampleWorkId?: string;
}

const SOURCE_NAMES: Record<string, string> = { 'open-library': 'Open Library', ncert: 'NCERT' };

function editionLabel(edition: BookDetail['editions'][number]): string {
  if (edition.publisher && edition.format)
    return `${edition.publisher} ${edition.format.toLowerCase()}`;
  return edition.publisher ?? edition.title ?? 'Edition';
}

function fromApi(book: BookDetail): BookView {
  return {
    id: book.id,
    slug: book.slug,
    title: book.title,
    subtitle: book.subtitle,
    authors: book.authors,
    lang: book.language === 'en' ? undefined : book.language,
    ageFrom: book.ageFrom,
    ageTo: book.ageTo,
    subjects: book.subjects.slice(0, 3),
    schoolClass: book.schoolClass,
    editions: book.editions.length ? book.editions.map(toEditionView) : [unknownEdition(book)],
    origin: {
      name: SOURCE_NAMES[book.source] ?? book.source,
      url: book.sourceUrl,
      fetchedAt: new Date(book.fetchedAt),
      sample: false,
    },
  };
}

function toEditionView(edition: BookDetail['editions'][number]): EditionView {
  return {
    key: edition.isbn13 ?? edition.id,
    isbn13: edition.isbn13,
    label: editionLabel(edition),
    publisher: edition.publisher,
    year: edition.publishedYear,
    pages: edition.pages,
    format: edition.format,
    language: languageName(edition.language),
    cover: edition.cover,
  };
}

/**
 * A few catalogue books have no edition on record yet (Open Library listed the work without
 * one). They still get a page, with no ISBN and so no shops, instead of "not found".
 */
function unknownEdition(book: BookDetail): EditionView {
  return {
    key: 'unknown',
    isbn13: null,
    label: 'Edition not known yet',
    publisher: null,
    year: null,
    pages: null,
    format: null,
    language: languageName(book.language),
    cover: null,
  };
}

function fromSample(work: SampleWork): BookView {
  return {
    slug: work.id,
    title: work.title,
    subtitle: work.subtitle ?? null,
    authors: work.authors,
    lang: work.editions[0]?.language === 'Hindi' ? 'hi' : undefined,
    ageFrom: work.ages[0],
    ageTo: work.ages[1],
    subjects: work.subjects,
    schoolClass: null,
    editions: work.editions.map((edition) => ({
      key: edition.isbn13,
      isbn13: edition.isbn13,
      label: edition.label,
      publisher: edition.publisher,
      year: edition.year,
      pages: edition.pages ?? null,
      format: edition.format,
      language: edition.language,
      cover: null,
    })),
    origin: { name: 'Sample data', url: null, fetchedAt: null, sample: true },
    sampleWorkId: work.id,
  };
}

/** A book by its URL id: the real catalogue first, then the sample books. */
export async function getBookView(slug: string): Promise<BookView | null> {
  if (/^[a-z0-9-]{1,120}$/.test(slug)) {
    const book = await fetchJson(`/books/${slug}`, bookDetailSchema);
    if (book) return fromApi(book);
  }
  const work = getWork(slug);
  return work ? fromSample(work) : null;
}

export function bookAgeLabel(book: {
  ageFrom: number;
  ageTo: number;
  schoolClass?: number | null;
}): string {
  if (book.schoolClass) return `Class ${book.schoolClass}`;
  return book.ageFrom === book.ageTo
    ? `Age ${book.ageFrom}`
    : `Ages ${book.ageFrom} to ${book.ageTo}`;
}

export interface SearchParams {
  q: string;
  age?: number;
  kind?: string;
  language?: string;
  schoolClass?: number;
  page: number;
}

/** Real search through the API, or null when it cannot be reached (the page then falls back). */
export async function searchCatalogue(params: SearchParams): Promise<SearchResponse | null> {
  const query = new URLSearchParams({ q: params.q, page: String(params.page), pageSize: '20' });
  for (const key of ['age', 'kind', 'language', 'schoolClass'] as const) {
    const value = params[key];
    if (value !== undefined) query.set(key, String(value));
  }
  // Search answers are cached in Redis by the API; the page itself asks every time.
  return fetchJson(`/search?${query}`, searchResponseSchema, { revalidate: 0 });
}

/** "Families who opened this also opened", from anonymous counts. Empty when there are none. */
export async function relatedBooksFor(slug: string): Promise<BookSummary[]> {
  const result = await fetchJson(`/books/${slug}/related`, relatedBooksResponseSchema);
  return result?.books ?? [];
}

/** "More like this": books about similar things, from book text only (R3). */
export async function similarBooksFor(slug: string): Promise<BookSummary[]> {
  const result = await fetchJson(`/books/${slug}/similar`, relatedBooksResponseSchema);
  return result?.books ?? [];
}

/** Most opened lately, across everyone, from anonymous counts. */
export async function trendingBooks(
  query: { age?: number; days?: number; limit?: number } = {},
): Promise<BookSummary[]> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) params.set(key, String(value));
  const result = await fetchJson(`/trending?${params}`, relatedBooksResponseSchema, {
    revalidate: 600,
  });
  return result?.books ?? [];
}
