/**
 * What the children's seed asks Open Library for. Each page returns up to 100 works; after
 * dropping books that are not for ages 6 to 14 or have no ISBN, about half are kept.
 * `pages` is for a target of 5,000 books and scales with the target.
 */
export interface SeedQuery {
  query: string;
  sort?: string;
  pages: number;
}

const BASE_TARGET = 5_000;

export const SEED_QUERIES: readonly SeedQuery[] = [
  // Most-read children's books first.
  { query: 'subject:"juvenile fiction"', sort: 'readinglog', pages: 40 },
  { query: 'subject:"picture books"', sort: 'readinglog', pages: 8 },
  { query: 'subject:"young adult fiction"', sort: 'readinglog', pages: 4 },
  { query: 'subject:"juvenile literature" -subject:fiction', sort: 'readinglog', pages: 12 },
  { query: 'subject:"children\'s stories"', sort: 'readinglog', pages: 4 },
  { query: 'subject:"comics & graphic novels" subject:juvenile', sort: 'readinglog', pages: 2 },
  // Indian languages and Indian publishers (ISBN prefixes 978-81 and 978-93 are India).
  { query: 'language:hin subject:children', pages: 5 },
  { query: 'subject:"juvenile fiction" language:hin', pages: 1 },
  { query: 'subject:"juvenile fiction" language:mar', pages: 1 },
  // Open Library answers 500 for deep pages of ISBN-prefix searches, so these stay short.
  { query: 'subject:"juvenile fiction" isbn:97893*', pages: 2 },
  { query: 'subject:"juvenile fiction" isbn:97881*', pages: 1 },
  // Indian children's authors.
  { query: 'author:"Ruskin Bond"', sort: 'readinglog', pages: 2 },
  { query: 'author:"Sudha Murty"', sort: 'readinglog', pages: 1 },
  { query: 'author:"Anushka Ravishankar"', pages: 1 },
  { query: 'author:"Paro Anand"', pages: 1 },
  { query: 'author:"Subhadra Sen Gupta"', pages: 1 },
  { query: 'author:"Deepa Agarwal"', pages: 1 },
];

export interface SeedPage {
  query: string;
  sort?: string;
  page: number;
}

/** Every page to fetch for a target size, at least one page per query. */
export function planSeed(target: number): SeedPage[] {
  const scale = target / BASE_TARGET;
  return SEED_QUERIES.flatMap(({ query, sort, pages }) =>
    Array.from({ length: Math.max(1, Math.round(pages * scale)) }, (_, i) => ({
      query,
      ...(sort ? { sort } : {}),
      page: i + 1,
    })),
  );
}
