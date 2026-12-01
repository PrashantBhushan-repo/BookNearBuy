import { BookCopy, CalendarClock, CircleAlert, Library, Tag, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export type BadgeKind = 'borrow' | 'new' | 'used' | 'rent' | 'stale';

const KINDS: Record<BadgeKind, { label: string; Icon: LucideIcon; className: string }> = {
  borrow: { label: 'Borrow', Icon: Library, className: 'border-accent-ink/45 text-accent-ink' },
  new: { label: 'New', Icon: Tag, className: 'border-rule-strong text-ink' },
  used: { label: 'Used', Icon: BookCopy, className: 'border-rule-strong text-ink' },
  rent: { label: 'Rent', Icon: CalendarClock, className: 'border-rule-strong text-ink' },
  stale: {
    label: 'Stale',
    Icon: CircleAlert,
    className: 'border-stale-ink/45 bg-stale-wash text-stale-ink',
  },
};

export interface BadgeProps {
  kind: BadgeKind;
  /** Replaces the default label, for example "Free to borrow". */
  children?: ReactNode;
  className?: string;
}

/** An acquisition type. The icon and word carry the meaning; colour only supports it. */
export function Badge({ kind, children, className }: BadgeProps) {
  const { label, Icon, className: kindClass } = KINDS[kind];
  return (
    <span
      className={cn(
        'label-caps inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5',
        kindClass,
        className,
      )}
    >
      <Icon aria-hidden className="size-3" strokeWidth={2.25} />
      {children ?? label}
    </span>
  );
}
