import { cn } from '@booknearbuy/ui';
import { FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';

/** Marks anything built on sample data. Demo data is always labelled. */
export function SampleNote({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        'inline-flex items-start gap-1.5 rounded-xs border border-dashed border-rule-strong px-2 py-1 text-xs text-ink-soft',
        className,
      )}
    >
      <FlaskConical aria-hidden className="mt-px size-3.5 shrink-0" />
      <span>
        <span className="font-semibold text-ink">Sample data.</span>{' '}
        {children ?? 'Shops, prices and distances are invented to preview the layout.'}
      </span>
    </p>
  );
}
