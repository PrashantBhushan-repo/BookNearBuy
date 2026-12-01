import { CircleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

/** Nothing to show. Says why and what to try next, aligned with the content around it. */
export function EmptyState({ icon: Icon, title, children, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex gap-4 border-t border-rule py-8', className)}>
      {Icon && (
        <span className="grid size-10 shrink-0 place-items-center rounded-xs bg-sunk text-ink-soft">
          <Icon aria-hidden className="size-5" />
        </span>
      )}
      <div className="max-w-prose">
        <h3 className="font-display text-lg text-ink">{title}</h3>
        {children && <div className="mt-1 text-sm text-ink-soft">{children}</div>}
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  children?: ReactNode;
  /** A retry button or link. */
  action?: ReactNode;
  /** A reference the reader can quote to support, for example a request id. */
  reference?: string;
  className?: string;
}

export function ErrorState({
  title = "We couldn't load this",
  children = 'This is a problem on our side, not with your connection. Try again in a moment.',
  action,
  reference,
  className,
}: ErrorStateProps) {
  return (
    <div role="alert" className={cn('flex gap-4 border-t-2 border-sale py-8', className)}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xs bg-sale-wash text-sale-ink">
        <CircleAlert aria-hidden className="size-5" />
      </span>
      <div className="max-w-prose">
        <h3 className="font-display text-lg text-ink">{title}</h3>
        <div className="mt-1 text-sm text-ink-soft">{children}</div>
        {reference && (
          <p className="mt-2 font-mono text-xs text-ink-soft">Reference: {reference}</p>
        )}
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}
