import { Button, EmptyState, cn } from '@booknearbuy/ui';
import { BookX } from 'lucide-react';
import Link from 'next/link';
import { CONTAINER } from '../lib/layout';

export default function NotFound() {
  return (
    <div className={cn(CONTAINER, 'max-w-2xl py-16')}>
      <p className="label-caps text-ink-soft">404</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">
        This page isn&rsquo;t on our shelves
      </h1>
      <EmptyState
        className="mt-6"
        icon={BookX}
        title="The link may be old, or the book was removed from the catalogue."
        action={
          <Button asChild variant="secondary">
            <Link href="/search">Search for the book instead</Link>
          </Button>
        }
      />
    </div>
  );
}
