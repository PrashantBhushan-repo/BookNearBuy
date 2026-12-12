'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { useSavedOrigin, withOrigin } from '../../../lib/saved-origin';

/**
 * The family's point lives in this browser only. When a book page opens without one in its
 * address (a link from a shelf or search), this puts the saved PIN code or rounded point there
 * once, so the server ranks the offers from it. Renders nothing.
 */
export function OriginSync() {
  const [origin] = useSavedOrigin();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const hasPoint = searchParams.has('pin') || searchParams.has('near');

  useEffect(() => {
    if (origin && !hasPoint) {
      router.replace(withOrigin(pathname, searchParams.toString(), origin), { scroll: false });
    }
  }, [origin, hasPoint, pathname, router, searchParams]);

  return null;
}
