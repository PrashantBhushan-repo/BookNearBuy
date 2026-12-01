'use client';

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
import { useState, type FormEvent } from 'react';
import { SAMPLE_AREA } from '../../fixtures/sample-data';
import { useLocalValue } from '../../lib/local-value';

const STORAGE_KEY = 'booknearbuy-area';

/**
 * Where distances are measured from. In this preview it only stores a label on this device;
 * PIN code lookup and real distances arrive with the provider directory (stage N1).
 */
export function LocationChip({ className }: { className?: string }) {
  const [area, setArea] = useLocalValue(STORAGE_KEY, SAMPLE_AREA);
  const [open, setOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string>();

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('area') ?? '').trim();
    if (!value) {
      setError('Type a PIN code or the name of your area.');
      return;
    }
    setArea(/^\d{6}$/.test(value) ? `PIN ${value}` : value);
    setOpen(false);
  };

  const useDeviceLocation = () => {
    if (!('geolocation' in navigator)) {
      setError('This browser cannot share your location. Type a PIN code instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      () => {
        // The position is not sent anywhere yet; only the label changes in this preview.
        setLocating(false);
        setArea('Your current location');
        setOpen(false);
      },
      () => {
        setLocating(false);
        setError('Location permission was not given. Type a PIN code instead.');
      },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };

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
          Near {area}
        </span>
      </DialogTrigger>
      <DialogContent
        title="Where should we measure from?"
        description="We sort shops and libraries by how far they are from here."
      >
        <form onSubmit={save} className="flex flex-col gap-4">
          <TextField
            name="area"
            label="PIN code or area"
            placeholder="440012 or Dharampeth"
            defaultValue={area === 'Your current location' ? '' : area}
            hint="Distances on this preview are sample values."
            error={error}
            autoComplete="postal-code"
          />
          <Button
            type="button"
            variant="secondary"
            loading={locating}
            onClick={useDeviceLocation}
            className="self-start"
          >
            {!locating && <LocateFixed aria-hidden />}
            Use my current location
          </Button>
          <div className="flex justify-end gap-2 border-t border-rule pt-4">
            <DialogClose asChild>
              <Button variant="quiet">Cancel</Button>
            </DialogClose>
            <Button type="submit">Save location</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
