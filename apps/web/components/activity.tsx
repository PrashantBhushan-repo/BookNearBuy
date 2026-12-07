'use client';

import Link from 'next/link';
import { useEffect, useRef, type ComponentProps } from 'react';
import { sendActivity } from '../lib/activity-client';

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
