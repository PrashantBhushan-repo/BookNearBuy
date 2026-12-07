import { languageName, type BookSummary } from '@booknearbuy/shared';
import { BookCover, EmptyState, cn } from '@booknearbuy/ui';
import { SearchX } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { SearchResultLink } from '../../components/activity';
import { SampleNote } from '../../components/sample-note';
import { bookAgeLabel, searchCatalogue, type SearchParams } from '../../lib/books';
import { ageLabel, searchWorks, workLang } from '../../lib/catalogue';
import { CONTAINER } from '../../lib/layout';
import { SearchFilters } from './filters';

export const metadata: Metadata = { title: 'Search' };
export const dynamic = 'force-dynamic';

const KIND_NAMES: Record<BookSummary['kind'], string> = {
  fiction: 'Story',
  'picture-book': 'Picture book',
  'non-fiction': 'Facts and true stories',
  poetry: 'Poems',
  comics: 'Comic',
  textbook: 'Textbook',
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const whole = (value: string | undefined, min: number, max: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

/** Reads the address bar; anything out of range is ignored rather than sent to the API. */
function readParams(raw: Record<string, string | string[] | undefined>): SearchParams {
  const kind = first(raw.kind);
  const language = first(raw.language);
  return {
    q: first(raw.q)?.trim().slice(0, 200) ?? '',
    age: whole(first(raw.age), 6, 14),
    kind: kind && kind in KIND_NAMES ? kind : undefined,
    language: language && /^[a-z]{2,3}$/.test(language) ? language : undefined,
    schoolClass: whole(first(raw.class), 1, 9),
    page: whole(first(raw.page), 1, 50) ?? 1,
  };
}

function pageHref(params: SearchParams, page: number): string {
  const next = new URLSearchParams();
  if (params.q) next.set('q', params.q);
  if (params.age) next.set('age', String(params.age));
  if (params.kind) next.set('kind', params.kind);
  if (params.language) next.set('language', params.language);
  if (params.schoolClass) next.set('class', String(params.schoolClass));
  if (page > 1) next.set('page', String(page));
  return `/search?${next}`;
}

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const params = readParams(await searchParams);
  const result = await searchCatalogue(params);

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <div className="grid gap-8 lg:grid-cols-[13rem_1fr]">
        <aside className="lg:pt-24">
          <Suspense>
            <SearchFilters />
          </Suspense>
        </aside>
        <div className="min-w-0">
          {result ? (
            <RealResults params={params} result={result} />
          ) : (
            <SampleResults query={params.q} />
          )}
        </div>
      </div>
    </div>
  );
}

function RealResults({
  params,
  result,
}: {
  params: SearchParams;
  result: NonNullable<Awaited<ReturnType<typeof searchCatalogue>>>;
}) {
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const filtered = Boolean(params.age || params.kind || params.language || params.schoolClass);

  return (
    <>
      <header className="border-b border-rule pb-5">
        <p className="label-caps text-ink-soft">
          {result.total === 1 ? '1 book' : `${result.total.toLocaleString('en-IN')} books`}
          {pages > 1 && ` · page ${result.page} of ${pages}`}
        </p>
        <h1 className="mt-1 font-display text-xl tracking-tight sm:text-2xl">
          {params.q ? <>Results for &ldquo;{params.q}&rdquo;</> : 'Browse children’s books'}
        </h1>
      </header>

      {result.results.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            icon={SearchX}
            title={
              result.isbn
                ? `We do not have ISBN ${result.isbn} yet`
                : `No books match “${params.q}”${filtered ? ' with these filters' : ''}`
            }
          >
            <p>
              {result.isbn
                ? 'We add books every week. Try the title or the author instead.'
                : filtered
                  ? 'Try clearing a filter: the book may be listed for a different age or language.'
                  : 'Try the author’s surname, fewer words, or the 13-digit ISBN from the back cover.'}
            </p>
          </EmptyState>
        </div>
      ) : (
        <ol className="border-b border-rule">
          {result.results.map((book) => (
            <ResultRow key={book.id} book={book} />
          ))}
        </ol>
      )}

      {pages > 1 && (
        <nav aria-label="Pages of results" className="mt-6 flex items-center justify-between">
          {result.page > 1 ? (
            <Link
              href={pageHref(params, result.page - 1)}
              className="text-sm text-accent-ink underline underline-offset-4"
            >
              Previous page
            </Link>
          ) : (
            <span />
          )}
          {result.page < pages && (
            <Link
              href={pageHref(params, result.page + 1)}
              className="text-sm text-accent-ink underline underline-offset-4"
            >
              Next page
            </Link>
          )}
        </nav>
      )}
    </>
  );
}

function ResultRow({ book }: { book: BookSummary }) {
  const lang = book.language === 'en' ? undefined : book.language;
  const details = [
    bookAgeLabel(book),
    KIND_NAMES[book.kind],
    book.language !== 'en' && book.language !== 'und' ? languageName(book.language) : null,
  ].filter(Boolean);

  return (
    <li className="border-t border-rule">
      <article className="flex gap-4 py-5 sm:gap-6">
        <BookCover
          title={book.title}
          authors={book.authors}
          src={book.cover?.thumb}
          lang={lang}
          size="thumb"
          decorative
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg leading-snug">
            <SearchResultLink
              workId={book.id}
              href={`/books/${book.slug}`}
              lang={lang}
              className="text-ink hover:underline hover:underline-offset-4"
            >
              {book.title}
            </SearchResultLink>
          </h2>
          {book.authors.length > 0 && (
            <p lang={lang} className="text-sm text-ink-soft">
              {book.authors.join(', ')}
            </p>
          )}
          <p className="mt-1 text-sm text-ink-soft">{details.join(' · ')}</p>
        </div>
      </article>
    </li>
  );
}

/** Used only when the API cannot be reached: the thirteen sample books. */
function SampleResults({ query }: { query: string }) {
  const results = searchWorks(query);
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="label-caps text-ink-soft">
            {results.length === 1 ? '1 book' : `${results.length} books`}
          </p>
          <h1 className="mt-1 font-display text-xl tracking-tight sm:text-2xl">
            {query ? <>Results for &ldquo;{query}&rdquo;</> : 'Every book in the sample catalogue'}
          </h1>
        </div>
        <SampleNote>
          The catalogue is not reachable, so this searches thirteen sample books.
        </SampleNote>
      </header>
      {results.length === 0 ? (
        <div className="mt-6">
          <EmptyState icon={SearchX} title={`No books match “${query}”`}>
            <p>Check the spelling, try the author’s surname, or type the 13-digit ISBN.</p>
          </EmptyState>
        </div>
      ) : (
        <ol className="border-b border-rule">
          {results.map((work) => (
            <li key={work.id} className="border-t border-rule">
              <article className="flex gap-4 py-5 sm:gap-6">
                <BookCover
                  title={work.title}
                  authors={work.authors}
                  lang={workLang(work)}
                  size="thumb"
                  decorative
                />
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-lg leading-snug">
                    <Link
                      href={`/books/${work.id}`}
                      lang={workLang(work)}
                      className="text-ink hover:underline hover:underline-offset-4"
                    >
                      {work.title}
                    </Link>
                  </h2>
                  <p lang={workLang(work)} className="text-sm text-ink-soft">
                    {work.authors.join(', ')}
                  </p>
                  <p className="mt-1 text-sm text-ink-soft">{ageLabel(work)}</p>
                </div>
              </article>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
