'use client';

import Link from 'next/link';
import type { ShelfExperiment } from '@booknearbuy/shared';
import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { sendActivity, sendExperimentClick } from '../lib/activity-client';

/** Counts one anonymous view of a book when its page opens. Renders nothing. */
export function BookViewBeacon({ workId }: { workId: string }) {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current === workId) return; // React may run effects twice in development
    sent.current = workId;
    sendActivity('book-view', workId);
  }, [workId]);
  return null;
}

/** A link to a book from search results that counts, anonymously, that it was chosen. */
export function SearchResultLink({
  workId,
  ...props
}: ComponentProps<typeof Link> & { workId: string }) {
  return <Link {...props} onClick={() => sendActivity('search-click', workId)} />;
}

/**
 * Wraps a shelf that is in an experiment and counts, anonymously, a click on any book in it.
 * Clicks anywhere else on the shelf (its heading, the "why" note) are not counted.
 */
export function ExperimentClicks({
  experiment,
  children,
}: {
  experiment: ShelfExperiment;
  children: ReactNode;
}) {
  return (
    <div
      onClick={(event) => {
        if ((event.target as Element).closest('a[href]')) sendExperimentClick(experiment);
      }}
    >
      {children}
    </div>
  );
}
