import { INTEREST_NAMES, languageName, type BookSummary, type Child } from '@booknearbuy/shared';
import { BookShelf, EmptyState, ShelfBook, cn } from '@booknearbuy/ui';
import { BookOpen } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { bookAgeLabel, listShelfBooks, searchCatalogue } from '../../../../lib/books';
import { CONTAINER } from '../../../../lib/layout';
import { getChild, getSignedInAccount } from '../../../../lib/session';

export const metadata: Metadata = { title: 'Books for your child' };
export const dynamic = 'force-dynamic';

/** Search words for each interest; the search forgives plurals and partial words. */
const INTEREST_QUERIES: Partial<Record<Child['interests'][number], string>> = {
  adventure: 'adventure',
  funny: 'humorous',
  mystery: 'mystery',
  fantasy: 'fantasy',
  animals: 'animals',
  science: 'science',
  space: 'space',
  history: 'history',
  mythology: 'mythology',
  sports: 'sports',
  olympiads: 'olympiad',
};

interface Shelf {
  title: string;
  why: string;
  books: BookSummary[];
}

/**
 * Shelves built only from what the parent told us (age, languages, interests, class), never
 * from what the child clicked: DPDP Act section 9(3) forbids behavioural monitoring of children.
 * Every shelf asks only for books whose reading age includes the child's age.
 */
async function shelvesFor(child: Child): Promise<Shelf[]> {
  const age = Math.round((child.age.from + child.age.to) / 2);
  const requests: Promise<Shelf | null>[] = [
    listShelfBooks({ age, kind: 'fiction', hasCover: true, limit: 12 }).then((books) => ({
      title: `Stories for age ${age}`,
      why: 'Much-read children’s novels that suit this age.',
      books: books ?? [],
    })),
    ...child.interests.map(async (interest) => {
      if (interest === 'poems' || interest === 'comics') {
        const books = await listShelfBooks({
          age,
          kind: interest === 'poems' ? 'poetry' : 'comics',
          limit: 12,
        });
        return {
          title: INTEREST_NAMES[interest],
          why: `Because you said ${child.nickname} enjoys these.`,
          books: books ?? [],
        };
      }
      const q = INTEREST_QUERIES[interest];
      if (!q) return null;
      const result = await searchCatalogue({ q, age, page: 1 });
      return {
        title: INTEREST_NAMES[interest],
        why: `Because you said ${child.nickname} enjoys these.`,
        books: result?.results.slice(0, 12) ?? [],
      };
    }),
    ...child.languages
      .filter((language) => language !== 'en')
      .map(async (language) => ({
        title: `In ${languageName(language)}`,
        why: `Books for this age with an edition in ${languageName(language)}.`,
        books: (await listShelfBooks({ age, language, limit: 12 })) ?? [],
      })),
  ];
  if (child.schoolClass) {
    requests.push(
      listShelfBooks({
        schoolClass: child.schoolClass,
        language: child.languages[0],
        limit: 12,
      }).then((books) => ({
        title: `Class ${child.schoolClass} textbooks`,
        why: 'This year’s NCERT books, in the first language you chose.',
        books: books ?? [],
      })),
    );
  }
  const shelves = await Promise.all(requests);
  return shelves.filter((shelf): shelf is Shelf => shelf !== null && shelf.books.length > 0);
}

export default async function ChildShelvesPage({ params }: PageProps<'/account/children/[id]'>) {
  const { id } = await params;
  if (!(await getSignedInAccount())) redirect(`/login?next=/account/children/${id}`);
  const child = await getChild(id);
  if (!child) notFound();
  const shelves = await shelvesFor(child);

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
