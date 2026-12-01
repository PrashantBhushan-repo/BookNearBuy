import { Badge, BookCover, EmptyState, cn } from '@booknearbuy/ui';
import { SearchX } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { SampleNote } from '../../components/sample-note';
import { ageLabel, availabilityLine, offersFor, searchWorks, workLang } from '../../lib/catalogue';
import { CONTAINER } from '../../lib/layout';
import { SearchFilters } from './filters';

export const metadata: Metadata = { title: 'Search' };
export const dynamic = 'force-dynamic';

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const params = await searchParams;
  const query = (Array.isArray(params.q) ? params.q[0] : params.q)?.trim() ?? '';
  const results = searchWorks(query);
  const now = new Date();

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="label-caps text-ink-soft">
            {results.length === 1 ? '1 book' : `${results.length} books`}
          </p>
          <h1 className="mt-1 font-display text-xl tracking-tight sm:text-2xl">
            {query ? <>Results for &ldquo;{query}&rdquo;</> : 'Every book in the sample catalogue'}
          </h1>
        </div>
        <SampleNote>Thirteen real books; the shops and prices are invented.</SampleNote>
      </header>

      <div className="mt-6 grid gap-8 lg:grid-cols-[13rem_1fr]">
        <aside>
          <SearchFilters />
        </aside>

        <div className="min-w-0">
          {results.length === 0 ? (
            <EmptyState icon={SearchX} title={`No books match “${query}”`}>
              <p>
                Check the spelling, try the author&rsquo;s surname, or type the 13-digit ISBN from
                the back cover. Search that forgives typos is on its way.
              </p>
            </EmptyState>
          ) : (
            <ol className="border-t border-rule">
              {results.map((work) => {
                const latest = [...work.editions].sort((a, b) => b.year - a.year)[0];
                const kinds = [...new Set(offersFor(work.id, now).map((offer) => offer.type))];
                const line = availabilityLine(work.id, now);
                return (
                  <li key={work.id} className="border-b border-rule">
                    <article className="flex gap-4 py-5 sm:gap-6">
                      <BookCover
                        title={work.title}
                        authors={work.authors}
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
                        <p className="mt-1 text-sm text-ink-soft">
                          {ageLabel(work)} ·{' '}
                          {work.editions.length > 1
                            ? `${work.editions.length} editions · latest ${latest?.year}`
                            : `${latest?.publisher}, ${latest?.year}`}
                          {latest?.language === 'Hindi' && ' · Hindi'}
                        </p>
                        {(line || kinds.length > 0) && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {kinds.map((kind) => (
                              <Badge key={kind} kind={kind} />
                            ))}
                            {line && (
                              <span className="tabular text-sm font-medium text-accent-ink">
                                {line}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
