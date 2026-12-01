import { Button, TextField, cn } from '@booknearbuy/ui';
import { FileSpreadsheet } from 'lucide-react';
import type { Metadata } from 'next';
import { SampleNote } from '../../components/sample-note';
import { getWork } from '../../lib/catalogue';
import { CONTAINER } from '../../lib/layout';
import { ListingRow } from './listing-row';

export const metadata: Metadata = { title: 'Your listings' };

const LISTINGS = [
  {
    workId: 'diary-of-a-wimpy-kid',
    isbn13: '9780141324906',
    type: 'new',
    price: 299,
    inStock: true,
  },
  {
    workId: 'five-on-a-treasure-island',
    isbn13: '9781444935011',
    type: 'new',
    price: 250,
    inStock: true,
  },
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    type: 'new',
    price: 399,
    inStock: true,
  },
  { workId: 'wonder', isbn13: '9780552565974', type: 'new', price: 399, inStock: false },
] as const;

export default function ProviderPortalPage() {
  return (
    <div className={cn(CONTAINER, 'max-w-xl py-8')}>
      <p className="label-caps text-ink-soft">Shop portal · preview</p>
      <h1 className="mt-1 font-display text-xl tracking-tight">Ruled Margin Books</h1>
      <p className="text-sm text-ink-soft">Dharampeth, Nagpur · 4 books listed</p>
      <SampleNote className="mt-3">This shop is invented; nothing here is saved.</SampleNote>

      <form className="mt-8 flex items-end gap-2" action="/provider">
        <TextField
          className="flex-1"
          name="isbn"
          label="Add a book"
          placeholder="ISBN from the back cover"
          inputMode="numeric"
          hint="Scan or type the 13 digits. Title search works too."
        />
        <Button type="submit" size="lg" className="mb-7">
          Find
        </Button>
      </form>

      <section aria-labelledby="listings" className="mt-6">
        <div className="flex items-baseline justify-between">
          <h2 id="listings" className="font-display text-lg">
            Your listings
          </h2>
          <Button variant="quiet" size="sm" disabled>
            <FileSpreadsheet aria-hidden />
            Upload a spreadsheet
          </Button>
        </div>
        <ul className="mt-2 border-t border-rule">
          {LISTINGS.map((listing) => {
            const work = getWork(listing.workId);
            if (!work) return null;
            return (
              <ListingRow
                key={listing.isbn13}
                title={work.title}
                authors={work.authors}
                isbn13={listing.isbn13}
                type={listing.type}
                price={listing.price}
                inStock={listing.inStock}
              />
            );
          })}
        </ul>
      </section>
    </div>
  );
}
