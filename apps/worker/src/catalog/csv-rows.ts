import {
  cleanSubjects,
  inferKind,
  inferReadingAge,
  notForChildren,
  type NormalizedBook,
} from '@booknearbuy/server';
import { bookKindSchema, toIsbn13, toLanguageTag } from '@booknearbuy/shared';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';

/**
 * The columns a catalogue CSV may have (header row required, UTF-8). Either a full row
 * (source, source_ref, title, language) or just an isbn13 to look up on Open Library.
 * Lists (authors, subjects) are separated by semicolons.
 */
export const CSV_COLUMNS = [
  'source',
  'source_ref',
  'title',
  'authors',
  'isbn13',
  'language',
  'publisher',
  'published_year',
  'pages',
  'kind',
  'age_from',
  'age_to',
  'school_class',
  'school_subject',
  'subjects',
  'source_url',
] as const;

const optionalText = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();
const optionalInt = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((v) => (v ? Number(v) : undefined))
    .pipe(z.number().int().min(min).max(max).optional())
    .optional();
const list = optionalText.transform((v) =>
  v
    ? v
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
    : [],
);

const rowSchema = z.object({
  source: optionalText,
  source_ref: optionalText,
  title: optionalText,
  authors: list,
  isbn13: optionalText,
  language: optionalText,
  publisher: optionalText,
  published_year: optionalInt(1450, 2100),
  pages: optionalInt(1, 5000),
  kind: optionalText.pipe(bookKindSchema.optional()),
  age_from: optionalInt(0, 99),
  age_to: optionalInt(0, 99),
  school_class: optionalInt(1, 9),
  school_subject: optionalText,
  subjects: list,
  source_url: optionalText.pipe(z.url().optional()),
});

export type CsvRowResult =
  | { type: 'book'; line: number; book: NormalizedBook }
  | { type: 'isbn'; line: number; isbn13: string }
  | { type: 'skip'; line: number; reason: string }
  | { type: 'error'; line: number; reason: string };

/** Turns one CSV row into a book, an ISBN to look up, a skip, or an error with the reason. */
export function readCsvRow(record: Record<string, string>, line: number): CsvRowResult {
  const parsed = rowSchema.safeParse(record);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { type: 'error', line, reason: `${issue?.path.join('.')}: ${issue?.message}` };
  }
  const row = parsed.data;

  const isbn13 = row.isbn13 ? toIsbn13(row.isbn13) : null;
  if (row.isbn13 && !isbn13)
    return { type: 'error', line, reason: `isbn13: "${row.isbn13}" is not a valid ISBN` };

  if (!row.title) {
    if (isbn13) return { type: 'isbn', line, isbn13 };
    return { type: 'error', line, reason: 'needs a title, or an isbn13 to look up' };
  }
  if (!row.source || !row.source_ref)
    return { type: 'error', line, reason: 'source and source_ref are required' };

  const language = row.language ? toLanguageTag(row.language) : null;
  if (!language)
    return { type: 'error', line, reason: `language: "${row.language ?? ''}" is not known` };

  if (notForChildren({ title: row.title, authors: row.authors, subjects: row.subjects })) {
    return { type: 'skip', line, reason: 'not for children' };
  }
  const age =
    row.age_from !== undefined && row.age_to !== undefined
      ? { from: Math.max(row.age_from, 6), to: Math.min(row.age_to, 14), source: 'source' as const }
      : inferReadingAge({ subjects: row.subjects, schoolClass: row.school_class });
  if (!age || age.from > age.to) return { type: 'skip', line, reason: 'not for ages 6 to 14' };

  return {
    type: 'book',
    line,
    book: {
      source: row.source,
      sourceRef: row.source_ref,
      sourceUrl: row.source_url ?? null,
      title: row.title,
      authors: row.authors,
      subjects: cleanSubjects(row.subjects),
      kind: row.kind ?? inferKind({ subjects: row.subjects, schoolClass: row.school_class }),
      age,
      language,
      schoolClass: row.school_class ?? null,
      schoolSubject: row.school_subject ?? null,
      editions: [
        {
          sourceRef: row.source_ref,
          isbn13,
          publisher: row.publisher ?? null,
          publishedYear: row.published_year ?? null,
          pages: row.pages ?? null,
          language,
        },
      ],
    },
  };
}

/** Parses a whole CSV file. Unknown columns are an error, so typos in headers are caught. */
export function readCsv(text: string): CsvRowResult[] {
  const records = parse(text, {
    columns: (header: string[]) => {
      const unknown = header.filter((h) => !(CSV_COLUMNS as readonly string[]).includes(h.trim()));
      if (unknown.length) throw new Error(`Unknown CSV columns: ${unknown.join(', ')}`);
      return header.map((h) => h.trim());
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: false,
  }) as Record<string, string>[];
  // Line 1 is the header, so the first record is line 2.
  return records.map((record, i) => readCsvRow(record, i + 2));
}
