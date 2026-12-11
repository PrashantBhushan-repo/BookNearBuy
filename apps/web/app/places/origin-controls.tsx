'use client';

import { Button } from '@booknearbuy/ui';
import { LocateFixed } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { deviceOrigin, placesHref, useSavedOrigin } from '../../lib/saved-origin';

/** Measures from this device, rounded to about 100 m, and remembers it on this device only. */
export function UseMyLocation() {
  const [, setOrigin] = useSavedOrigin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const router = useRouter();

  const locate = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const origin = await deviceOrigin();
      setOrigin(origin);
      router.push(placesHref(origin));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant="secondary" loading={busy} onClick={locate}>
        {!busy && <LocateFixed aria-hidden />}
        Use my location
      </Button>
      {error && (
        <p role="alert" className="text-sm text-sale-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * When the list opens with no point in the address, use the one saved on this device, if any.
 * The server cannot know it, because it never leaves the browser except in the address.
 */
export function ReturnToSavedOrigin() {
  const [origin] = useSavedOrigin();
  const router = useRouter();
  useEffect(() => {
    if (origin) router.replace(placesHref(origin));
  }, [origin, router]);
  return null;
}
