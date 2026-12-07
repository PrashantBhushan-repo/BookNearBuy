import {
  cleanSubjects,
  inferKind,
  inferReadingAge,
  notForChildren,
  type NormalizedBook,
  type NormalizedEdition,
} from '@booknearbuy/server';
import { toIsbn13, toLanguageTag } from '@booknearbuy/shared';
import type { EditionRecord, SearchDoc, WorkRecord } from './open-library.client.js';

export const OPEN_LIBRARY = 'open-library';

/** Languages of India: a record in one of these is kept even without an ISBN. */
const INDIAN_LANGUAGES = new Set([
  'hi',
  'mr',
  'ur',
  'bn',
  'ta',
  'te',
  'kn',
  'ml',
  'gu',
  'pa',
  'or',
  'as',
  'sa',
  'ne',
  'sd',
  'ks',
  'kok',
  'mai',
  'doi',
  'sat',
  'mni',
  'brx',
]);

export type MapResult =
  | { ok: true; book: NormalizedBook }
  | { ok: false; reason: 'no-title' | 'not-for-children' | 'no-isbn' | 'language' };

/**
 * Books for Indian children: English and Indian languages. "und" (not stated) is kept, since
 * many older records simply leave the language out.
 */
const isWantedLanguage = (tag: string) =>
  tag === 'en' || tag === 'und' || INDIAN_LANGUAGES.has(tag);

/** "21/10/2025", "Jul 15, 2008" or "2014" to 2025, 2008, 2014. */
export function yearFrom(text: string | undefined): number | null {
  const match = text?.match(/\b(1[5-9]\d\d|20\d\d)\b/);
  return match ? Number(match[1]) : null;
}

function firstIsbn13(isbns: readonly string[] | undefined): string | null {
  for (const raw of isbns ?? []) {
    const isbn = toIsbn13(raw);
    if (isbn) return isbn;
  }
  return null;
}

function languageOf(codes: readonly string[] | undefined): string | null {
  for (const code of codes ?? []) {
    const tag = toLanguageTag(code.replace('/languages/', ''));
    if (tag) return tag;
  }
  return null;
}

interface Context {
  coverUrl: (coverId: number) => string;
  rawKey: string;
}

/** One search result (a work plus its best edition) to a book, or the reason it was skipped. */
export function mapSearchDoc(doc: SearchDoc, context: Context): MapResult {
  const title = doc.title?.trim();
  if (!title) return { ok: false, reason: 'no-title' };

  const subjects = doc.subject ?? [];
  if (notForChildren({ title, authors: doc.author_name ?? [], subjects })) {
    return { ok: false, reason: 'not-for-children' };
  }
  const age = inferReadingAge({ subjects });
  if (!age) return { ok: false, reason: 'not-for-children' };

  const best = doc.editions?.docs[0];
  const isbn13 = firstIsbn13(best?.isbn);
  const language = languageOf(best?.language) ?? languageOf(doc.language) ?? 'und';
  if (!isWantedLanguage(language)) return { ok: false, reason: 'language' };
  if (!isbn13 && !INDIAN_LANGUAGES.has(language)) return { ok: false, reason: 'no-isbn' };

  // The book's own language: English whenever an English edition exists, because the
  // "best edition" a query returns may be a translation (Harry Potter came back in Hindi for a
  // Hindi query). The edition keeps its real language, and the language filter looks at editions.
  const workLanguage = doc.language?.includes('eng') ? 'en' : language;

  const coverId = best?.cover_i ?? doc.cover_i;
  const editions: NormalizedEdition[] = best
    ? [
        {
          sourceRef: best.key,
          isbn13,
          title: best.title ?? null,
          publisher: best.publisher?.[0] ?? null,
          publishedYear: yearFrom(best.publish_date?.[0]),
          pages: best.number_of_pages_median ?? null,
          language,
          coverSourceUrl: coverId ? context.coverUrl(coverId) : null,
        },
      ]
    : [];

  return {
    ok: true,
    book: {
      source: OPEN_LIBRARY,
      sourceRef: doc.key,
      sourceUrl: `https://openlibrary.org${doc.key}`,
      rawKey: context.rawKey,
      title,
      subtitle: doc.subtitle ?? null,
      authors: doc.author_name ?? [],
      subjects: cleanSubjects(subjects),
      kind: inferKind({ subjects }),
      age,
      language: workLanguage,
      firstPublished: doc.first_publish_year ?? null,
      sourcePopularity: doc.readinglog_count ?? 0,
      editions,
    },
  };
}

/** An ISBN lookup (edition, its work and author names) to a book. */
export function mapIsbnRecord(
  input: { isbn13: string; edition: EditionRecord; work: WorkRecord; authors: string[] },
  context: Context,
): MapResult {
  const { edition, work } = input;
  const title = (work.title ?? edition.title)?.trim();
  if (!title) return { ok: false, reason: 'no-title' };

  const subjects = work.subjects ?? [];
  if (notForChildren({ title, authors: input.authors, subjects })) {
    return { ok: false, reason: 'not-for-children' };
  }
  const age = inferReadingAge({ subjects });
  if (!age) return { ok: false, reason: 'not-for-children' };

  const language = languageOf(edition.languages?.map((l) => l.key)) ?? 'und';
  if (!isWantedLanguage(language)) return { ok: false, reason: 'language' };
  const coverId = edition.covers?.find((id) => id > 0) ?? work.covers?.find((id) => id > 0);

  return {
    ok: true,
    book: {
      source: OPEN_LIBRARY,
      sourceRef: work.key,
      sourceUrl: `https://openlibrary.org${work.key}`,
      rawKey: context.rawKey,
      title,
      subtitle: work.subtitle ?? null,
      authors: input.authors,
      subjects: cleanSubjects(subjects),
      kind: inferKind({ subjects }),
      age,
      language,
      firstPublished: yearFrom(work.first_publish_date),
      editions: [
        {
          sourceRef: edition.key,
          isbn13: input.isbn13,
          title: edition.title ?? null,
          publisher: edition.publishers?.[0] ?? null,
          publishedYear: yearFrom(edition.publish_date),
          pages: edition.number_of_pages ?? null,
          format: edition.physical_format ?? null,
          language,
          coverSourceUrl: coverId ? context.coverUrl(coverId) : null,
        },
      ],
    },
  };
}
