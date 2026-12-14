'use client';

import { pincodeSchema } from '@booknearbuy/shared';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  TextField,
  cn,
} from '@booknearbuy/ui';
import { LocateFixed, MapPin } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import {
  DEFAULT_LABEL,
  deviceOrigin,
  findPincode,
  placesHref,
  useSavedOrigin,
  withOrigin,
  type SavedOrigin,
} from '../../lib/saved-origin';

/**
 * Where distances are measured from: a PIN code, or this device's location rounded to about
 * 100 m. Kept in this browser only; sent to our API with each places request, never stored.
 */
export function LocationChip({ className }: { className?: string }) {
  const [origin, setOrigin] = useSavedOrigin();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'pin' | 'device'>();
  const [error, setError] = useState<string>();
  const router = useRouter();
  const pathname = usePathname();

  const choose = (next: SavedOrigin) => {
    setOrigin(next);
    setOpen(false);
    // On the places list and book pages the results depend on the point: load them again.
    if (pathname === '/places') router.push(placesHref(next));
    // Book pages compare offers from the point (N6); home and a child's shelves show what is
    // nearby (R8). Each is drawn on the server, so the point goes in the address.
    else if (
      pathname === '/' ||
      pathname.startsWith('/books/') ||
      pathname.startsWith('/account/children/')
    )
      router.replace(withOrigin(pathname, window.location.search, next), { scroll: false });
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('pincode') ?? '').trim();
    if (!pincodeSchema.safeParse(value).success) {
      setError('Type the 6-digit PIN code, for example 440012.');
      return;
    }
    setBusy('pin');
    try {
      const found = await findPincode(value);
      if (found) choose(found);
      else setError(`We could not find PIN code ${value}. Check the digits on a letter or bill.`);
    } catch {
      setError('We could not look the PIN code up just now. Try again in a minute.');
    } finally {
      setBusy(undefined);
    }
  };

  const useDevice = async () => {
    setBusy('device');
    try {
      choose(await deviceOrigin());
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const label = origin
    ? origin.pincode
      ? `${origin.label} (${origin.pincode})`
      : origin.label
    : DEFAULT_LABEL;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(undefined);
      }}
    >
      <DialogTrigger
        className={cn(
          'inline-flex max-w-full items-center gap-1.5 rounded-full border border-rule-strong',
          'px-3 py-1 text-sm text-ink hover:bg-sunk',
          className,
        )}
      >
        <MapPin aria-hidden className="size-3.5 shrink-0 text-accent-ink" />
        <span className="truncate">
          <span className="sr-only">Change location. Current: </span>
          Near {label}
        </span>
      </DialogTrigger>
      <DialogContent
        title="Where should we measure from?"
        description="We sort shops and libraries by how far they are from here, in a straight line."
      >
        <form onSubmit={save} className="flex flex-col gap-4">
          <TextField
            name="pincode"
            label="PIN code"
            placeholder="440012"
            inputMode="numeric"
            maxLength={6}
            defaultValue={origin?.pincode ?? ''}
            hint="Kept on this device only. We use it to measure distances and do not store it."
            error={error}
            autoComplete="postal-code"
          />
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'device'}
            onClick={useDevice}
            className="self-start"
          >
            {busy !== 'device' && <LocateFixed aria-hidden />}
            Use my current location
          </Button>
          <p className="text-xs text-ink-soft">
            Your location is rounded to about 100 metres, the size of a street, before it is used.
          </p>
          <div className="flex justify-end gap-2 border-t border-rule pt-4">
            <DialogClose asChild>
              <Button variant="quiet">Cancel</Button>
            </DialogClose>
            <Button type="submit" loading={busy === 'pin'}>
              Save location
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
