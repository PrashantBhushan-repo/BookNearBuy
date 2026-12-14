'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { useSavedOrigin, withOrigin } from '../lib/saved-origin';

/**
 * The saved location is kept in this browser only (localStorage), which the server cannot read.
 * When a page that uses it (a book page, home, a child's shelves) opens without one in its
 * address, this adds it once, so the server can rank offers (N6) and show what is nearby (R8).
 */
export function OriginSync() {
  const [origin] = useSavedOrigin();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const present = params.has('pin') || params.has('near');

  useEffect(() => {
    if (origin && !present) {
      router.replace(withOrigin(pathname, params.toString(), origin), { scroll: false });
    }
  }, [origin, present, pathname, params, router]);

  return null;
}
