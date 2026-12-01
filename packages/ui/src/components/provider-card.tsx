import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Badge, type BadgeKind } from './badge';
import { DistanceTag, FreshnessTag, PriceTag } from './tags';

export type ProviderCategory =
  'library' | 'bookstore' | 'stall' | 'online-new' | 'online-used' | 'rental';

const CATEGORY_LABEL: Record<ProviderCategory, string> = {
  library: 'Library',
  bookstore: 'Bookshop',
  stall: 'Book stall',
  'online-new': 'Online, new',
  'online-used': 'Online, used',
  rental: 'Rental',
};

export interface ProviderCardProps {
  providerName: string;
  category: ProviderCategory;
  /** Neighbourhood, for example "Sitabuldi, Nagpur". */
  area?: string;
  offerType: Exclude<BadgeKind, 'stale'>;
  /** Rupees; 0 for a free library loan. */
  price: number;
  /** For example "for 14 days" or "+ ₹40 delivery". */
  priceNote?: string;
  deposit?: number;
  distanceKm?: number;
  travelMinutes?: number;
  /** For online sellers instead of a distance, for example "Delivers by Fri, 5 Dec". */
  deliveryNote?: string;
  condition?: string;
  copiesAvailable?: number;
  /** For example "Membership ₹50 a year". */
  membershipNote?: string;
  /** The edition's ISBN-13, shown like a catalogue number. */
  catalogueNumber?: string;
  updatedAt: Date | string;
  staleAfterHours: number;
  now: Date;
  /**
   * A vermilion flag for the best price, with words that say exactly what is cheapest,
   * for example "Cheapest to own" (a free library loan is cheaper still).
   */
  flag?: string;
  action?: ReactNode;
  className?: string;
}

/** One way to get the book, laid out like a library index card. */
export function ProviderCard({
  providerName,
  category,
  area,
  offerType,
  price,
  priceNote,
  deposit,
  distanceKm,
  travelMinutes,
  deliveryNote,
  condition,
  copiesAvailable,
  membershipNote,
  catalogueNumber,
  updatedAt,
  staleAfterHours,
  now,
  flag,
  action,
  className,
}: ProviderCardProps) {
  const flagged = Boolean(flag);
  const rows: [string, ReactNode][] = [];
  rows.push([
    'Price',
    <span key="price" className="flex flex-wrap items-baseline gap-x-2">
      <PriceTag amount={price} suffix={priceNote} best={flagged} />
      {deposit !== undefined && (
        <span className="tabular text-sm text-ink-soft">+ ₹{deposit} deposit</span>
      )}
    </span>,
  ]);
  if (distanceKm !== undefined)
    rows.push(['Distance', <DistanceTag key="d" km={distanceKm} minutes={travelMinutes} />]);
  if (deliveryNote) rows.push(['Delivery', deliveryNote]);
  if (condition) rows.push(['Condition', condition]);
  if (copiesAvailable !== undefined)
    rows.push([
      'Copies',
      copiesAvailable === 1 ? '1 on the shelf' : `${copiesAvailable} on the shelf`,
    ]);
  if (membershipNote) rows.push(['Membership', membershipNote]);

  return (
    <article
      className={cn(
        'relative rounded-xs border border-rule bg-card px-5 pt-4 pb-7',
        flagged && 'border-t-2 border-t-sale',
        className,
      )}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge kind={offerType} />
          <span className="label-caps text-ink-soft">{CATEGORY_LABEL[category]}</span>
        </div>
        {catalogueNumber && (
          <span className="font-mono text-xs text-ink-soft" title="ISBN-13">
            {catalogueNumber}
          </span>
        )}
      </header>

      <div className="mt-2 flex items-baseline justify-between gap-3">
        <h3 className="font-display text-lg leading-snug text-ink">{providerName}</h3>
        {flag && <span className="label-caps shrink-0 text-sale-ink">{flag}</span>}
      </div>
      {area && <p className="text-sm text-ink-soft">{area}</p>}

      <dl className="mt-3 border-t border-rule text-sm">
        {rows.map(([term, detail]) => (
          <div key={term} className="grid grid-cols-[6.5rem_1fr] gap-3 border-b border-rule py-2">
            <dt className="text-ink-soft">{term}</dt>
            <dd className="text-ink">{detail}</dd>
          </div>
        ))}
      </dl>

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <FreshnessTag updatedAt={updatedAt} staleAfterHours={staleAfterHours} now={now} />
        {action}
      </footer>

      {/* The rod hole punched in every catalogue card. */}
      <span
        aria-hidden
        className="absolute bottom-2 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-paper shadow-[inset_0_1px_1px_var(--shadow-color)]"
      />
    </article>
  );
}
