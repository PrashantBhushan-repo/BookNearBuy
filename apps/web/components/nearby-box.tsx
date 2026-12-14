import type { HomeFeedResponse } from '@booknearbuy/shared';
import { MapPin } from 'lucide-react';
import Link from 'next/link';
import type { Origin } from '../lib/places';
import { withQuery } from '../lib/feed-location';

const LINK = 'text-accent-ink underline underline-offset-4';

/**
 * The box beside the home page's search (R8): a few books for the shown age that shops and
 * libraries near the family have today, from the "On a shelf near you" shelf. Real stock only,
 * so it says plainly when there is no location, nothing nearby, or the check failed.
 */
export function NearbyBox({
  feed,
  location,
}: {
  feed: HomeFeedResponse | null;
  location: { origin?: Origin; query: string };
}) {
  const shelf = feed?.shelves.find((s) => s.key === 'near:any');
  const books = (shelf?.books ?? []).filter((book) => shelf?.notes?.[book.id]).slice(0, 4);
  const age = feed?.selected.age;

  return (
    <aside
      aria-labelledby="on-shelves"
      className="self-start rounded-xs border border-rule bg-card px-5 pt-4 pb-5"
    >
      <h2 id="on-shelves" className="label-caps flex items-center gap-1.5 text-ink-soft">
        <MapPin aria-hidden className="size-3.5" />
        {location.origin ? `On shelves near ${location.origin.label}` : 'On shelves near you'}
      </h2>

      {!location.origin ? (
        <p className="mt-3 border-t border-rule pt-3 text-sm text-ink-soft">
          Choose your PIN code or location with the button at the top of the page. Then each shelf
          shows which books a bookshop, stall or library within 5 km has today, and for how much.
          The location stays on this device.
        </p>
      ) : !feed ? (
        <p className="mt-3 border-t border-rule pt-3 text-sm text-ink-soft">
          We could not check the shelves near you just now. Try again in a minute.
        </p>
      ) : books.length === 0 ? (
        <p className="mt-3 border-t border-rule pt-3 text-sm text-ink-soft">
          No shop or library within {feed.nearby?.radiusKm ?? 5} km lists books for age {age} yet.{' '}
          <Link href={withQuery('/places', location.query)} className={LINK}>
            See the places near you
          </Link>
          .
        </p>
      ) : (
        <ul className="mt-3 border-t border-rule">
          {books.map((book) => (
            <li key={book.id} className="border-b border-rule py-3">
              <Link
                href={withQuery(`/books/${book.slug}`, location.query)}
                lang={book.language === 'en' ? undefined : book.language}
                className="font-display text-base leading-snug text-ink hover:underline hover:underline-offset-4"
              >
                {book.title}
              </Link>
              <p className="tabular mt-0.5 text-sm text-accent-ink">{shelf?.notes?.[book.id]}</p>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
