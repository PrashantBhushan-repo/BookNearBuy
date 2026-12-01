import { cn } from '../lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('rounded-xs bg-sunk motion-safe:animate-pulse-soft', className)}
    />
  );
}

/** Same footprint as a BookShelf, so the page doesn't jump when books arrive. */
export function BookShelfSkeleton({ count = 6, label = 'Loading books' }) {
  return (
    <div role="status" className="min-w-0">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-7 w-64 max-w-full" />
      <Skeleton className="mt-2 h-4 w-48 max-w-full" />
      <div className="mt-6 flex gap-5 overflow-hidden pb-4 sm:gap-6">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="w-28 shrink-0 sm:w-32">
            <Skeleton className="aspect-[2/3] w-full" />
            <Skeleton className="mt-3 h-4 w-11/12" />
            <Skeleton className="mt-1.5 h-3.5 w-2/3" />
          </div>
        ))}
      </div>
      <Skeleton className="h-1.5 w-full" />
    </div>
  );
}

export function ProviderCardSkeleton({ label = 'Loading where to get it' }) {
  return (
    <div role="status" className="rounded-xs border border-rule bg-card px-5 pt-4 pb-7">
      <span className="sr-only">{label}</span>
      <div className="flex justify-between">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-4 w-32" />
      </div>
      <Skeleton className="mt-3 h-6 w-3/5" />
      <Skeleton className="mt-1.5 h-4 w-2/5" />
      <div className="mt-3 border-t border-rule">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex gap-3 border-b border-rule py-2.5">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-28" />
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-between">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  );
}

export function SearchResultSkeleton({ label = 'Searching' }) {
  return (
    <div role="status" className="flex gap-4 border-b border-rule py-5">
      <span className="sr-only">{label}</span>
      <Skeleton className="aspect-[2/3] w-14 shrink-0" />
      <div className="flex-1">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="mt-2 h-4 w-1/3" />
        <Skeleton className="mt-3 h-4 w-1/2" />
      </div>
    </div>
  );
}
