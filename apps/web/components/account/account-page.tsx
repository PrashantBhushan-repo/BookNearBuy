import { cn } from '@booknearbuy/ui';
import type { ReactNode } from 'react';
import { CONTAINER } from '../../lib/layout';

/** The frame for sign-in and account pages: a narrow, left-aligned column. */
export function AccountPage({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow?: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn(CONTAINER, 'py-10 sm:py-14')}>
      <div className="max-w-md">
        {eyebrow && <p className="label-caps text-ink-soft">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-2xl tracking-tight text-ink">{title}</h1>
        {intro && <div className="mt-3 text-base text-ink-soft">{intro}</div>}
        <div className="mt-8">{children}</div>
      </div>
    </div>
  );
}

/** A message above a form: an error, or a notice. */
export function FormMessage({ tone, children }: { tone: 'error' | 'notice'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'mb-5 rounded-xs border px-3 py-2 text-sm',
        tone === 'error'
          ? 'border-sale-ink/40 bg-sale-wash text-ink'
          : 'border-accent-ink/40 bg-accent-wash text-ink',
      )}
    >
      {children}
    </p>
  );
}
