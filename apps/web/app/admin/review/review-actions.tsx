'use client';

import type { ReviewAction, ReviewItem } from '@booknearbuy/shared';
import {
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  inputClasses,
  Label,
} from '@booknearbuy/ui';
import { Check, EyeOff, Eye } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { callApi } from '../../../lib/auth-client';

const AGES = Array.from({ length: 9 }, (_, i) => 6 + i);

/**
 * What an editor can do with one book. Every action goes to the API, which records it in the
 * audit trail; the page then reloads so the book moves to the right list.
 */
export function ReviewActions({ book }: { book: ReviewItem }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(action: ReviewAction): Promise<boolean> {
    setBusy(true);
    setError('');
    const result = await callApi('POST', `admin/review/books/${book.id}`, action);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    router.refresh();
    return true;
  }

  if (book.hiddenAt) {
    return (
      <div className="flex flex-col items-start gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => send({ action: 'unhide' })}
        >
          <Eye aria-hidden />
          Show again
        </Button>
        <ErrorLine message={error} />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap gap-2">
        {!book.reviewedAt && (
          <Button size="sm" disabled={busy} onClick={() => send({ action: 'approve' })}>
            <Check aria-hidden />
            Looks right
          </Button>
        )}
        <AgeForm book={book} busy={busy} onSave={send} />
        <HideDialog book={book} busy={busy} onHide={send} />
      </div>
      <ErrorLine message={error} />
    </div>
  );
}

function ErrorLine({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="text-sm text-sale-ink">
      {message}
    </p>
  ) : null;
}

function AgeSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className={cn(inputClasses, 'w-20 tabular')}
      >
        {AGES.map((age) => (
          <option key={age} value={age}>
            {age}
          </option>
        ))}
      </select>
    </div>
  );
}

function AgeForm({
  book,
  busy,
  onSave,
}: {
  book: ReviewItem;
  busy: boolean;
  onSave: (action: ReviewAction) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(book.ageFrom);
  const [to, setTo] = useState(book.ageTo);
  const wrongWay = from > to;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm">
          Change age
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`Reading age for ${book.title}`}
        description="Your age replaces the one from our rules and stays through every later import."
      >
        <div className="mt-5 flex items-end gap-4">
          <AgeSelect label="From" value={from} onChange={setFrom} />
          <AgeSelect label="To" value={to} onChange={setTo} />
        </div>
        {wrongWay && <p className="mt-2 text-sm text-sale-ink">“From” must not be above “To”.</p>}
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            disabled={busy || wrongWay}
            onClick={async () => {
              if (await onSave({ action: 'set-age', ageFrom: from, ageTo: to })) setOpen(false);
            }}
          >
            Save ages {from} to {to}
          </Button>
          <DialogClose asChild>
            <Button variant="quiet">Cancel</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function HideDialog({
  book,
  busy,
  onHide,
}: {
  book: ReviewItem;
  busy: boolean;
  onHide: (action: ReviewAction) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const id = useId();
  const tooShort = reason.trim().length < 3;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="destructive" size="sm">
          <EyeOff aria-hidden />
          Hide
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`Hide ${book.title}?`}
        description="It leaves search, shelves and recommendations straight away. You can show it again from the Hidden list."
      >
        <div className="mt-5 flex flex-col gap-1.5">
          <Label htmlFor={id}>Why is it not right for children aged 6 to 14?</Label>
          <textarea
            id={id}
            value={reason}
            maxLength={300}
            rows={3}
            onChange={(event) => setReason(event.target.value)}
            className={cn(inputClasses, 'h-auto py-2')}
          />
          <p className="text-sm text-ink-soft">The next editor reads this in the audit trail.</p>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            variant="destructive"
            disabled={busy || tooShort}
            onClick={async () => {
              if (await onHide({ action: 'hide', reason: reason.trim() })) setOpen(false);
            }}
          >
            Hide this book
          </Button>
          <DialogClose asChild>
            <Button variant="quiet">Keep it</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
