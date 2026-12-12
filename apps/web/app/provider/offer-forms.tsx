'use client';

import {
  OFFER_CONDITIONS,
  saveOfferResponseSchema,
  type Offer,
  type OfferCondition,
  type OfferType,
} from '@booknearbuy/shared';
import { Badge, BookCover, Button, Input, Select, TextField, useToast } from '@booknearbuy/ui';
import { CheckCheck, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { callApi } from '../../lib/auth-client';

const TYPE_OPTIONS: { value: OfferType; label: string }[] = [
  { value: 'new', label: 'New copy, to buy' },
  { value: 'used', label: 'Used copy, to buy' },
  { value: 'borrow', label: 'To borrow (library)' },
  { value: 'rent', label: 'To rent' },
];

const CONDITION_LABEL: Record<OfferCondition, string> = {
  'like-new': 'Like new',
  good: 'Good',
  fair: 'Fair, well read',
};

/** "299" or "299.50" rupees to whole paise; null when it is not a price. */
export function toPaise(rupees: string): number | null {
  const text = rupees.trim().replace(/^₹\s*/, '').replace(/,/g, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

const rupees = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

function ErrorLine({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="text-sm text-sale-ink">
      {message}
    </p>
  ) : null;
}

/**
 * Adds a book by ISBN. A book we do not have yet is fetched in the background; the form says so
 * and keeps what was typed, so the owner can press Save again a minute later.
 */
export function AddOfferForm({ providerId }: { providerId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [type, setType] = useState<OfferType>('new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [waiting, setWaiting] = useState<string>();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const get = (name: string) => String(data.get(name) ?? '').trim();
    const pricePaise = toPaise(get('price'));
    if (pricePaise === null) {
      setFieldErrors({ pricePaise: 'Type the price in rupees, for example 299 or 0 for free.' });
      return;
    }
    const copies = get('copies');
    const body = {
      isbn: get('isbn'),
      type,
      pricePaise,
      depositPaise: get('deposit') ? toPaise(get('deposit')) : null,
      rentalDays: type === 'rent' ? Number(get('rentalDays')) || null : null,
      condition: type === 'used' ? get('condition') || null : null,
      copies: copies ? Number(copies) : null,
      note: get('note') || null,
      url: get('url') || null,
    };
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    const result = await callApi('POST', `portal/places/${providerId}/offers`, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      setFieldErrors(result.fieldErrors);
      return;
    }
    const saved = saveOfferResponseSchema.parse(result.data);
    if (saved.status === 'looking-up') {
      setWaiting(saved.isbn13);
      return;
    }
    setWaiting(undefined);
    form.reset();
    setType('new');
    toast({
      title: saved.created ? 'Added' : 'Updated',
      description: `“${saved.offer.title}” is saved.`,
    });
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xs border border-rule bg-card p-4 sm:p-5">
      <h2 className="font-display text-lg">Add a book</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="isbn"
          label="ISBN"
          required
          inputMode="numeric"
          placeholder="978…"
          hint="The 13 digits above the barcode on the back cover."
          error={fieldErrors.isbn}
        />
        <Select
          label="How families get it"
          name="type"
          value={type}
          onValueChange={(value) => setType(value as OfferType)}
          options={TYPE_OPTIONS}
        />
        <TextField
          name="price"
          label={
            type === 'borrow' ? 'Fee for a loan (₹)' : type === 'rent' ? 'Rent (₹)' : 'Price (₹)'
          }
          required
          inputMode="decimal"
          defaultValue={type === 'borrow' ? '0' : undefined}
          key={type === 'borrow' ? 'borrow' : 'priced'}
          hint={type === 'borrow' ? 'Leave 0 if members borrow for free.' : undefined}
          error={fieldErrors.pricePaise}
        />
        {type === 'rent' && (
          <TextField
            name="rentalDays"
            label="For how many days"
            required
            inputMode="numeric"
            placeholder="14"
            error={fieldErrors.rentalDays}
          />
        )}
        {(type === 'rent' || type === 'borrow') && (
          <TextField
            name="deposit"
            label="Deposit (₹), if any"
            inputMode="decimal"
            error={fieldErrors.depositPaise}
          />
        )}
        {type === 'used' && (
          <Select
            label="Condition"
            name="condition"
            defaultValue="good"
            options={OFFER_CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABEL[c] }))}
          />
        )}
        <TextField
          name="copies"
          label="Copies on the shelf"
          inputMode="numeric"
          hint="Optional. Leave empty if you do not count."
          error={fieldErrors.copies}
        />
        <TextField
          name="note"
          label="Note for families"
          maxLength={140}
          placeholder="Members only · Ask at the counter"
          error={fieldErrors.note}
        />
        <TextField
          name="url"
          label="This book on your website"
          type="url"
          inputMode="url"
          maxLength={500}
          placeholder="https://…"
          hint="Optional. Families who tap your website go straight to this page if it is on your own site."
          error={fieldErrors.url}
          className="sm:col-span-2"
        />
      </div>
      {waiting && (
        <p role="status" className="rounded-xs bg-stale-wash px-3 py-2 text-sm text-stale-ink">
          We don&rsquo;t have ISBN {waiting} yet and are fetching its details now. Press Save again
          in a minute; what you typed is kept.
        </p>
      )}
      <ErrorLine message={error} />
      <Button type="submit" loading={busy} className="justify-self-start">
        Save
      </Button>
    </form>
  );
}

/** One listed book, editable with a thumb: price, in or out of stock, remove. */
export function OfferRow({ providerId, offer }: { providerId: string; offer: Offer }) {
  const router = useRouter();
  const toast = useToast();
  const priceId = useId();
  const [price, setPrice] = useState(rupees(offer.pricePaise));
  const [busy, setBusy] = useState<'save' | 'stock' | 'delete'>();
  const [error, setError] = useState<string>();
  const url = `portal/places/${providerId}/offers/${offer.id}`;

  const send = async (kind: 'save' | 'stock', body: object) => {
    setBusy(kind);
    setError(undefined);
    const result = await callApi('PATCH', url, body);
    setBusy(undefined);
    if (!result.ok) return setError(result.message || 'Could not save. Try again.');
    router.refresh();
  };

  const savePrice = () => {
    const pricePaise = toPaise(price);
    if (pricePaise === null) return setError('Type the price in rupees, for example 299.');
    void send('save', { pricePaise });
  };

  const remove = async () => {
    setBusy('delete');
    const result = await callApi('DELETE', url);
    setBusy(undefined);
    if (!result.ok) return setError(result.message || 'Could not remove. Try again.');
    toast({ title: 'Removed', description: `“${offer.title}” is no longer listed.` });
    router.refresh();
  };

  const detail = [
    offer.condition ? CONDITION_LABEL[offer.condition] : null,
    offer.rentalDays ? `for ${offer.rentalDays} days` : null,
    offer.depositPaise ? `₹${rupees(offer.depositPaise)} deposit` : null,
    offer.copies !== null ? `${offer.copies} on the shelf` : null,
    offer.note,
  ].filter(Boolean);

  return (
    <li className="flex gap-3 border-b border-rule py-4">
      <BookCover
        title={offer.title}
        authors={offer.authors}
        src={offer.coverThumb ?? undefined}
        size="thumb"
        decorative
      />
      <div className="min-w-0 flex-1">
        <p className="font-display text-base leading-snug text-ink line-clamp-2">{offer.title}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-2">
          <Badge kind={offer.type} />
          <span className="font-mono text-xs text-ink-soft">{offer.isbn13}</span>
        </p>
        {detail.length > 0 && <p className="mt-1 text-sm text-ink-soft">{detail.join(' · ')}</p>}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={priceId} className="text-xs text-ink-soft">
              Price (₹)
            </label>
            <Input
              id={priceId}
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              inputMode="decimal"
              className="tabular h-12 w-28 text-lg"
            />
          </div>
          <Button
            size="lg"
            loading={busy === 'save'}
            disabled={price === rupees(offer.pricePaise)}
            onClick={savePrice}
          >
            Save price
          </Button>
          <Button
            variant={offer.inStock ? 'secondary' : 'destructive'}
            size="lg"
            aria-pressed={offer.inStock}
            loading={busy === 'stock'}
            onClick={() => send('stock', { inStock: !offer.inStock })}
          >
            {offer.inStock ? 'In stock' : 'Out of stock'}
          </Button>
          <Button
            variant="quiet"
            size="lg"
            loading={busy === 'delete'}
            onClick={remove}
            aria-label={`Remove ${offer.title}`}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
        <ErrorLine message={error} />
      </div>
    </li>
  );
}

/** "Everything is still right": refreshes every offer's confirmation date at once. */
export function ConfirmAllButton({ providerId, count }: { providerId: string; count: number }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const confirm = async () => {
    setBusy(true);
    setError(undefined);
    const result = await callApi('POST', `portal/places/${providerId}/offers/confirm`);
    setBusy(false);
    if (!result.ok) return setError(result.message || 'Could not confirm. Try again.');
    toast({ title: 'Thank you', description: 'Families now see your prices as checked today.' });
    router.refresh();
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="secondary" loading={busy} disabled={count === 0} onClick={confirm}>
        {!busy && <CheckCheck aria-hidden />}
        All {count} still correct
      </Button>
      <ErrorLine message={error} />
    </div>
  );
}
