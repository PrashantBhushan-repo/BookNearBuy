import { BookShelf, EmptyState, ShelfBook, cn } from '@booknearbuy/ui';
import { BookOpen } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { bookAgeLabel } from '../../../../lib/books';
import { CONTAINER } from '../../../../lib/layout';
import { getChild, getChildShelves, getSignedInAccount } from '../../../../lib/session';

export const metadata: Metadata = { title: 'Books for your child' };
export const dynamic = 'force-dynamic';

export default async function ChildShelvesPage({ params }: PageProps<'/account/children/[id]'>) {
  const { id } = await params;
  if (!(await getSignedInAccount())) redirect(`/login?next=/account/children/${id}`);
  const child = await getChild(id);
  if (!child) notFound();
  // Built from the parent's declared profile by the recommendation service (stage R2):
  // precomputed lists in Redis, every shelf limited to the child's age.
  const result = await getChildShelves(child.id);
  const shelves = result?.shelves ?? [];

  return (
    <div className={cn(CONTAINER, 'py-10')}>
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
          shelves.map((shelf) => (
            <BookShelf key={shelf.title} title={shelf.title} why={shelf.why}>
              {shelf.books.map((book) => (
                <ShelfBook
                  key={book.id}
                  href={`/books/${book.slug}`}
                  title={book.title}
                  authors={book.authors}
                  coverSrc={book.cover?.card}
                  lang={book.language === 'en' ? undefined : book.language}
                  meta={bookAgeLabel(book)}
                />
              ))}
            </BookShelf>
          ))
        )}
      </div>
    </div>
  );
}
