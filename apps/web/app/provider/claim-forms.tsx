'use client';

import { PHYSICAL_KINDS, roundCoordinate } from '@booknearbuy/shared';
import { Button, Select, TextField } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../lib/auth-client';

const KIND_LABEL: Record<(typeof PHYSICAL_KINDS)[number], string> = {
  bookstore: 'Bookshop',
  library: 'Library',
  stall: 'Book stall (new or used)',
};

function ErrorLine({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="text-sm text-sale-ink">
      {message}
    </p>
  ) : null;
}

/** "I run this place": asks for the person's role there and sends the claim to an editor. */
export function ClaimPlaceForm({ providerId, name }: { providerId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!open) {
    return (
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        I run this place
      </Button>
    );
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const role = String(new FormData(event.currentTarget).get('role') ?? '').trim();
    setBusy(true);
    setError(undefined);
    const result = await callApi('POST', 'portal/claims', { providerId, role });
    setBusy(false);
    if (!result.ok) return setError(result.message || 'Could not send. Try again.');
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2">
      <TextField
        name="role"
        label={`Your role at ${name}`}
        placeholder="Owner, Librarian"
        required
        minLength={2}
        maxLength={80}
        className="w-56"
      />
      <Button type="submit" loading={busy} className="mb-0.5">
        Send to BookNearBuy
      </Button>
      <ErrorLine message={error} />
    </form>
  );
}

/**
 * A place that is not in our list yet. Its position is the PIN code's centre unless the owner,
 * standing in the shop, shares the device's location (a shop's address is public, so this is
 * not rounded like a family's).
 */
export function NewPlaceForm() {
  const router = useRouter();
  const [kind, setKind] = useState<string>('bookstore');
  const [point, setPoint] = useState<{ lat: number; lng: number }>();
  const [busy, setBusy] = useState<'send' | 'locate'>();
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const locate = () => {
    if (!('geolocation' in navigator)) return setError('This browser cannot share a location.');
    setBusy('locate');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setBusy(undefined);
        // Five decimals is about a metre: the shop's door, which families need to find it.
        const round5 = (v: number) => Math.round(v * 1e5) / 1e5;
        setPoint({ lat: round5(position.coords.latitude), lng: round5(position.coords.longitude) });
      },
      () => {
        setBusy(undefined);
        setError('Location permission was not given; we will use the PIN code’s centre.');
      },
      { timeout: 10_000, enableHighAccuracy: true },
    );
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? '').trim();
    const place = {
      name: get('name'),
      kind,
      address: get('address'),
      pincode: get('pincode'),
      phone: get('phone') || null,
      website: get('website') || null,
      lat: point?.lat ?? null,
      lng: point?.lng ?? null,
    };
    setBusy('send');
    setError(undefined);
    setFieldErrors({});
    const result = await callApi('POST', 'portal/claims', { place, role: get('role') });
    setBusy(undefined);
    if (!result.ok) {
      setError(result.message || 'Could not send. Try again.');
      setFieldErrors(result.fieldErrors);
      return;
    }
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <TextField name="name" label="Name on the board" required error={fieldErrors['place.name']} />
      <Select
        label="Kind of place"
        name="kind"
        value={kind}
        onValueChange={setKind}
        options={PHYSICAL_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
      />
      <TextField
        name="address"
        label="Address"
        required
        className="sm:col-span-2"
        placeholder="Shop 4, Near Shankar Nagar Square"
        error={fieldErrors['place.address']}
      />
      <TextField
        name="pincode"
        label="PIN code"
        required
        inputMode="numeric"
        maxLength={6}
        error={fieldErrors['place.pincode']}
      />
      <TextField name="phone" label="Phone, for families" inputMode="tel" />
      <TextField
        name="website"
        label="Website, if any"
        type="url"
        placeholder="https://"
        error={fieldErrors['place.website']}
      />
      <TextField name="role" label="Your role there" required placeholder="Owner" />
      <div className="flex flex-col items-start gap-1 sm:col-span-2">
        <Button type="button" variant="secondary" loading={busy === 'locate'} onClick={locate}>
          {point ? 'Location saved' : 'I am at the shop: use this location'}
        </Button>
        <p className="text-xs text-ink-soft">
          {point
            ? `Families will be sent to ${roundCoordinate(point.lat)}, ${roundCoordinate(point.lng)} (about).`
            : 'Optional. Without it we place you at the middle of your PIN code area.'}
        </p>
      </div>
      <ErrorLine message={error} />
      <Button type="submit" loading={busy === 'send'} className="justify-self-start sm:col-span-2">
        Send to BookNearBuy
      </Button>
    </form>
  );
}
