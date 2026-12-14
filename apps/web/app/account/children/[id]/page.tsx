import { BookShelf, EmptyState, ShelfBook, cn } from '@booknearbuy/ui';
import { BookOpen } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ExperimentClicks } from '../../../../components/activity';
import { OriginSync } from '../../../../components/origin-sync';
import { bookAgeLabel } from '../../../../lib/books';
import { feedLocation, withQuery } from '../../../../lib/feed-location';
import { CONTAINER } from '../../../../lib/layout';
import { getChild, getChildShelves, getSignedInAccount } from '../../../../lib/session';

export const metadata: Metadata = { title: 'Books for your child' };
export const dynamic = 'force-dynamic';

export default async function ChildShelvesPage({
  params,
  searchParams,
}: PageProps<'/account/children/[id]'>) {
  const { id } = await params;
  // R8: a saved location in the address adds what is on a shelf nearby.
  const location = await feedLocation(await searchParams);
  if (!(await getSignedInAccount())) redirect(`/login?next=/account/children/${id}`);
  const child = await getChild(id);
  if (!child) notFound();
  // Built from the parent's declared profile by the recommendation service (stage R2):
  // precomputed lists in Redis, every shelf limited to the child's age.
  const result = await getChildShelves(child.id, location.point);
  const shelves = result?.shelves ?? [];

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <Suspense>
        <OriginSync />
      </Suspense>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="label-caps text-ink-soft">
            {child.age.from === child.age.to
              ? `Age ${child.age.from}`
              : `Ages ${child.age.from} to ${child.age.to}`}
            {child.schoolClass && ` · Class ${child.schoolClass}`}
          </p>
          <h1 className="mt-1 font-display text-2xl tracking-tight">Books for {child.nickname}</h1>
        </div>
        <Link
          href={`/account/children/${child.id}/edit`}
          className="text-sm text-accent-ink underline underline-offset-4"
        >
          Edit {child.nickname}&rsquo;s profile
        </Link>
      </header>
      <p className="mt-4 max-w-2xl text-sm text-ink-soft">
        Chosen from the age, languages and interests you gave us. We do not track what{' '}
        {child.nickname} reads or clicks.
      </p>

      <div className="mt-10 flex flex-col gap-14">
        {shelves.length === 0 ? (
          <EmptyState icon={BookOpen} title="No shelves yet">
            <p>The catalogue could not be reached. Try again in a minute.</p>
          </EmptyState>
        ) : (
          shelves.map((shelf) => {
            const books = (
              <BookShelf key={shelf.key} title={shelf.title} why={shelf.why}>
                {shelf.books.map((book) => (
                  <ShelfBook
                    key={book.id}
                    href={withQuery(`/books/${book.slug}`, location.query)}
                    title={book.title}
                    authors={book.authors}
                    coverSrc={book.cover?.card}
                    lang={book.language === 'en' ? undefined : book.language}
                    meta={shelf.notes?.[book.id] ?? bookAgeLabel(book)}
                  />
                ))}
              </BookShelf>
            );
            // Shelves in an experiment (R7, R8) count clicks too, as on the home page.
            return shelf.experiment ? (
              <ExperimentClicks key={shelf.key} experiment={shelf.experiment}>
                {books}
              </ExperimentClicks>
            ) : (
              books
            );
          })
        )}
      </div>
    </div>
  );
}
