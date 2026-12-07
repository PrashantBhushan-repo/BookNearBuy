import { BookShelf, FreshnessTag, SearchField, ShelfBook, cn } from '@booknearbuy/ui';
import Link from 'next/link';
import { SampleNote } from '../components/sample-note';
import { SAMPLE_AREA, type SampleWork } from '../fixtures/sample-data';
import { bookAgeLabel, listShelfBooks, trendingBooks } from '../lib/books';
import { availabilityLine, getWork, offersFor, workLang } from '../lib/catalogue';
import { CONTAINER } from '../lib/layout';

// Freshness is shown relative to the time of the request.
export const dynamic = 'force-dynamic';

function byIds(ids: string[]): SampleWork[] {
  return ids.flatMap((id) => getWork(id) ?? []);
}

/**
 * Shelves from the real catalogue. They are the same for everyone for now: picks for each
 * child come with the recommendation stages. Each line says plainly what the shelf is.
 */
const LIVE_SHELVES: { title: string; why: string; query: Parameters<typeof listShelfBooks>[0] }[] =
  [
    {
      title: 'Stories for ages 7 to 9',
      why: 'The children’s novels readers log most often, for a child who reads on their own.',
      query: { age: 8, kind: 'fiction', hasCover: true, limit: 12 },
    },
    {
      title: 'Picture books for ages 6 and 7',
      why: 'Big pictures and few words, to read together or alone.',
      query: { kind: 'picture-book', hasCover: true, limit: 12 },
    },
    {
      title: 'For readers aged 12 to 14',
      why: 'Longer novels for confident readers.',
      query: { age: 13, kind: 'fiction', hasCover: true, limit: 12 },
    },
    {
      title: 'True stories and how things work',
      why: 'Non-fiction for curious 10 year olds: animals, space, history and people.',
      query: { age: 10, kind: 'non-fiction', hasCover: true, limit: 12 },
    },
    {
      title: 'Books in Hindi',
      why: 'हिंदी में कहानियाँ और किताबें, for every age from 6 to 14.',
      query: { language: 'hi', limit: 12 },
    },
    {
      title: 'NCERT textbooks for Class 6',
      why: 'This year’s textbooks, in English. Other languages are on each book’s page.',
      query: { schoolClass: 6, language: 'en', limit: 12 },
    },
  ];

const SAMPLE_SHELVES = [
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

export default async function HomePage() {
  const now = new Date();
  const live = await Promise.all(
    LIVE_SHELVES.map(async (shelf) => ({ ...shelf, books: await listShelfBooks(shelf.query) })),
  );
  const trending = await trendingBooks({ days: 7, limit: 12 });
  // A shelf of the week appears only once enough families have opened books.
  if (trending.length >= 4) {
    live.unshift({
      title: 'Most opened this week',
      why: 'Counted anonymously across every family on BookNearBuy. We do not track who opened what.',
      query: {},
      books: trending,
    });
  }
  // If the API is down or the catalogue is empty, show the sample shelves instead.
  const liveShelves = live.filter((shelf) => (shelf.books?.length ?? 0) > 0);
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
        {liveShelves.length > 0 ? (
          <>
            <p className="max-w-2xl text-sm text-ink-soft">
              Real books from our catalogue of children’s books. These shelves are the same for
              everyone for now; picks for your child come in the next part of the build.
            </p>
            {liveShelves.map((shelf) => (
              <BookShelf key={shelf.title} title={shelf.title} why={shelf.why}>
                {(shelf.books ?? []).map((book) => (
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
            ))}
          </>
        ) : (
          <SampleShelves now={now} />
        )}
      </div>
    </>
  );
}

/** The preview shelves, used only when the catalogue cannot be reached. */
function SampleShelves({ now }: { now: Date }) {
  return (
    <>
      <SampleNote className="self-start">
        The catalogue is not reachable, so these shelves show sample books.
      </SampleNote>
      {SAMPLE_SHELVES.map((shelf) => (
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
    </>
  );
}
