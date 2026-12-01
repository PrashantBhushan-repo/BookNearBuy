import { BookShelf, FreshnessTag, SearchField, ShelfBook, cn } from '@booknearbuy/ui';
import Link from 'next/link';
import { SampleNote } from '../components/sample-note';
import { SAMPLE_AREA, type SampleWork } from '../fixtures/sample-data';
import { availabilityLine, getWork, offersFor, workLang } from '../lib/catalogue';
import { CONTAINER } from '../lib/layout';

// Freshness is shown relative to the time of the request.
export const dynamic = 'force-dynamic';

function byIds(ids: string[]): SampleWork[] {
  return ids.flatMap((id) => getWork(id) ?? []);
}

const SHELVES = [
  {
    title: 'First chapter books for ages 7 to 9',
    why: 'Short chapters and big type, for children just starting to read on their own.',
    books: byIds([
      'grandmas-bag-of-stories',
      'matilda',
      'charlie-and-the-chocolate-factory',
      'five-on-a-treasure-island',
      'the-blue-umbrella',
      'the-gruffalo',
    ]),
  },
  {
    title: 'Borrow free near Sitabuldi',
    why: 'Library copies within 5 km, confirmed on the shelf in the last two days.',
    books: byIds([
      'grandmas-bag-of-stories',
      'idgah',
      'the-blue-umbrella',
      'matilda',
      'harry-potter-philosophers-stone',
    ]),
  },
  {
    title: "Because you looked at Harry Potter and the Philosopher's Stone",
    why: 'Other books that families who opened it went on to look for.',
    books: byIds([
      'harry-potter-chamber-of-secrets',
      'wonder',
      'diary-of-a-wimpy-kid',
      'five-on-a-treasure-island',
      'matilda',
      'the-room-on-the-roof',
    ]),
  },
  {
    title: 'Indian stories for ages 10 to 14',
    why: 'Ruskin Bond, Premchand in Hindi, and Kalam in his own words.',
    books: byIds(['the-room-on-the-roof', 'idgah', 'wings-of-fire', 'the-blue-umbrella']),
  },
];

export default function HomePage() {
  const now = new Date();
  // The nearest copy of each book, one line per book.
  const nearby = [
    'harry-potter-philosophers-stone',
    'idgah',
    'wings-of-fire',
    'diary-of-a-wimpy-kid',
  ]
    .flatMap((id) =>
      offersFor(id, now)
        .filter((offer) => (offer.distanceKm ?? 99) <= 3.5)
        .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0))
        .slice(0, 1),
    )
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

  return (
    <>
      <section className={cn(CONTAINER, 'grid gap-10 pt-10 pb-14 lg:grid-cols-[7fr_5fr] lg:pt-16')}>
        <div className="max-w-2xl">
          <p className="label-caps text-ink-soft">Near {SAMPLE_AREA}</p>
          <h1 className="mt-3 font-display text-2xl tracking-tight text-ink sm:text-3xl">
            Which book are you after?
          </h1>
          <p className="mt-4 max-w-xl text-base text-ink-soft sm:text-lg">
            Books for readers aged 6 to 14. Search by title, author or ISBN. We check libraries,
            bookshops, stalls, rentals and online sellers, then show the nearest copy first and the
            cheapest one beside it.
          </p>
          <SearchField size="lg" className="mt-7 max-w-xl" label="Search for a book" />
          <p className="mt-3 text-sm text-ink-soft">
            Try{' '}
            <Link
              href="/search?q=ruskin+bond"
              className="text-accent-ink underline underline-offset-4"
            >
              Ruskin Bond
            </Link>
            ,{' '}
            <Link
              href="/search?q=wimpy+kid"
              className="text-accent-ink underline underline-offset-4"
            >
              Wimpy Kid
            </Link>{' '}
            or{' '}
            <Link
              href="/search?q=9780143333623"
              className="font-mono text-accent-ink underline underline-offset-4"
            >
              9780143333623
            </Link>
          </p>
        </div>

        <aside
          aria-labelledby="on-shelves"
          className="self-start rounded-xs border border-rule bg-card px-5 pt-4 pb-5"
        >
          <h2 id="on-shelves" className="label-caps text-ink-soft">
            On shelves near you today
          </h2>
          <ul className="mt-3 border-t border-rule">
            {nearby.map((offer) => {
              const work = getWork(offer.workId);
              if (!work) return null;
              return (
                <li
                  key={`${offer.workId}-${offer.providerId}`}
                  className="border-b border-rule py-3"
                >
                  <Link
                    href={`/books/${work.id}`}
                    lang={workLang(work)}
                    className="font-display text-base leading-snug text-ink hover:underline hover:underline-offset-4"
                  >
                    {work.title}
                  </Link>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {offer.type === 'borrow'
                      ? `${offer.copies ?? 1} to borrow`
                      : `${offer.type === 'used' ? 'Used' : 'New'}, ₹${offer.price}`}{' '}
                    at {offer.provider.name}, <span className="tabular">{offer.distanceKm} km</span>
                  </p>
                  <FreshnessTag
                    className="mt-1"
                    updatedAt={offer.updatedAt}
                    staleAfterHours={offer.provider.staleAfterHours}
                    now={now}
                  />
                </li>
              );
            })}
          </ul>
          <SampleNote className="mt-4" />
        </aside>
      </section>

      <div className={cn(CONTAINER, 'flex flex-col gap-14')}>
        <SampleNote className="self-start">
          These shelves preview the layout. Personal recommendations come in the next part of the
          build.
        </SampleNote>
        {SHELVES.map((shelf) => (
          <BookShelf key={shelf.title} title={shelf.title} why={shelf.why}>
            {shelf.books.map((work) => (
              <ShelfBook
                key={work.id}
                href={`/books/${work.id}`}
                title={work.title}
                authors={work.authors}
                lang={workLang(work)}
                meta={availabilityLine(work.id, now)}
              />
            ))}
          </BookShelf>
        ))}
      </div>
    </>
  );
}
