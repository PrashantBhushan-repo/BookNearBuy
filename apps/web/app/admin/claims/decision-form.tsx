'use client';

import { Button, TextField } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../../lib/auth-client';

/** Approve, or reject with a reason the person will see. */
export function ClaimDecisionForm({ claimId }: { claimId: string }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const decide = async (body: object) => {
    setBusy(true);
    setError(undefined);
    const result = await callApi('POST', `admin/claims/${claimId}`, body);
    setBusy(false);
    if (!result.ok) return setError(result.message || 'Could not save. Try again.');
    router.refresh();
  };

  const reject = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    void decide({ decision: 'reject', reason });
  };

  return (
    <div className="mt-4 flex flex-col items-start gap-3">
      {rejecting ? (
        <form onSubmit={reject} className="flex flex-wrap items-end gap-2">
          <TextField
            name="reason"
            label="Reason (they will see it)"
            required
            minLength={3}
            maxLength={300}
            className="w-80 max-w-full"
          />
          <Button type="submit" variant="destructive" loading={busy}>
            Reject
          </Button>
          <Button type="button" variant="quiet" onClick={() => setRejecting(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex gap-2">
          <Button loading={busy} onClick={() => decide({ decision: 'approve' })}>
            Approve
          </Button>
          <Button variant="secondary" onClick={() => setRejecting(true)}>
            Reject…
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-sale-ink">
          {error}
        </p>
      )}
    </div>
  );
}
