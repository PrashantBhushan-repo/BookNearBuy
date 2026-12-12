import { Button, EmptyState, cn } from '@booknearbuy/ui';
import { PackageX } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTAINER } from '../../lib/layout';

export const metadata: Metadata = {
  title: 'No longer listed',
  robots: { index: false, follow: false },
};

const SLUG = /^[a-z0-9-]{1,200}$/;

/**
 * Where /r/:offerId sends a family when the offer they clicked has just sold out, has not been
 * confirmed for 30 days, or its place or book was hidden (N7). The book page can be up to a
 * minute behind the shop, so this happens; say so plainly and point back to the book.
 */
export default async function OfferGonePage({ searchParams }: PageProps<'/offer-gone'>) {
  const raw = (await searchParams).book;
  const book = typeof raw === 'string' && SLUG.test(raw) ? raw : undefined;
  return (
    <div className={cn(CONTAINER, 'max-w-2xl py-16')}>
      <p className="label-caps text-ink-soft">No longer listed</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">
        That copy went off the shelf a moment ago
      </h1>
      <EmptyState
        className="mt-6"
        icon={PackageX}
        title="The place sold it, lent it out, or hasn't confirmed it for a while, so we didn't send you there."
        action={
          <Button asChild variant="secondary">
            {book ? (
              <Link href={`/books/${book}`}>See who else has this book</Link>
            ) : (
              <Link href="/search">Search for the book again</Link>
            )}
          </Button>
        }
      />
    </div>
  );
}
