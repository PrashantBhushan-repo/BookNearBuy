import { CircleAlert, Clock } from 'lucide-react';
import {
  formatAge,
  formatDistance,
  formatInr,
  formatTravelTime,
  isStale as isOlderThan,
} from '../lib/format';
import { cn } from '../lib/cn';

export interface PriceTagProps {
  /** Rupees. 0 reads as "Free". */
  amount: number;
  /** Shown after the price in quieter text, for example "for 14 days". */
  suffix?: string;
  size?: 'sm' | 'md' | 'lg';
  /** The cheapest option on the page: vermilion. */
  best?: boolean;
  className?: string;
}

export function PriceTag({ amount, suffix, size = 'md', best = false, className }: PriceTagProps) {
  return (
    <span className={cn('inline-flex items-baseline gap-1.5', className)}>
      <span
        className={cn(
          'tabular font-semibold',
          size === 'sm' && 'text-sm',
          size === 'md' && 'text-base',
          size === 'lg' && 'font-display text-xl',
          best ? 'text-sale-ink' : 'text-ink',
        )}
      >
        {amount === 0 ? 'Free' : formatInr(amount)}
      </span>
      {suffix && <span className="text-sm text-ink-soft">{suffix}</span>}
    </span>
  );
}

export interface DistanceTagProps {
  km: number;
  /** Travel time, when a route has been calculated. */
  minutes?: number;
  className?: string;
}

export function DistanceTag({ km, minutes, className }: DistanceTagProps) {
  return (
    <span className={cn('tabular', className)}>
      {formatDistance(km)}
      {minutes !== undefined && (
        <span className="text-ink-soft"> · {formatTravelTime(minutes)}</span>
      )}
    </span>
  );
}

export interface FreshnessTagProps {
  updatedAt: Date | string;
  /** After this many hours the data may be out of date and the tag turns amber. */
  staleAfterHours: number;
  /** The time "now" is measured from. Pass it from the server so the text is stable. */
  now: Date;
  className?: string;
}

/** How old a price or stock figure is. Every offer shows one. */
export function FreshnessTag({ updatedAt, staleAfterHours, now, className }: FreshnessTagProps) {
  const date = typeof updatedAt === 'string' ? new Date(updatedAt) : updatedAt;
  const stale = isOlderThan(date, staleAfterHours, now);
  const Icon = stale ? CircleAlert : Clock;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs',
        stale ? 'text-stale-ink' : 'text-ink-soft',
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      <time dateTime={date.toISOString()}>
        updated {formatAge(date, now)}
        {stale && ' · may have changed'}
      </time>
    </span>
  );
}
