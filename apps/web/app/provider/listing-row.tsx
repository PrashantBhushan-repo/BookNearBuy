'use client';

import { Badge, BookCover, Button, Input, useToast, type BadgeKind } from '@booknearbuy/ui';
import { useId, useState } from 'react';

export interface ListingRowProps {
  title: string;
  authors: string[];
  isbn13: string;
  type: Exclude<BadgeKind, 'stale'>;
  price: number;
  inStock: boolean;
}

/** One listing a shop owner can edit with a thumb: big targets, numeric keypad for prices. */
export function ListingRow({ title, authors, isbn13, type, price, inStock }: ListingRowProps) {
  const toast = useToast();
  const priceId = useId();
  const [available, setAvailable] = useState(inStock);

  return (
    <li className="flex gap-3 border-b border-rule py-4">
      <BookCover title={title} authors={authors} size="thumb" decorative />
      <div className="min-w-0 flex-1">
        <p className="font-display text-base leading-snug text-ink line-clamp-2">{title}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-2">
          <Badge kind={type} />
          <span className="font-mono text-xs text-ink-soft">{isbn13}</span>
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={priceId} className="text-xs text-ink-soft">
              Price (₹)
            </label>
            <Input
              id={priceId}
              defaultValue={price}
              inputMode="numeric"
              pattern="[0-9]*"
              className="tabular h-12 w-28 text-lg"
            />
          </div>
          <Button
            variant={available ? 'secondary' : 'destructive'}
            size="lg"
            aria-pressed={available}
            onClick={() => setAvailable((value) => !value)}
          >
            {available ? 'In stock' : 'Out of stock'}
          </Button>
          <Button
            size="lg"
            onClick={() =>
              toast({
                title: 'Preview only',
                description: `Changes to “${title}” aren't saved yet.`,
              })
            }
          >
            Save
          </Button>
        </div>
      </div>
    </li>
  );
}
