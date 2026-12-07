'use client';

import { Button, TextField } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormMessage } from '../../../components/account/account-page';
import { callApi, type AuthResult } from '../../../lib/auth-client';

export function DeleteAccountForm() {
  const router = useRouter();
  const [result, setResult] = useState<AuthResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const answer = await callApi('POST', 'account/delete', {
      password: String(new FormData(event.currentTarget).get('password') ?? ''),
    });
    setBusy(false);
    setResult(answer);
    if (answer.ok) {
      router.replace('/account-deleted');
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {result && !result.ok && <FormMessage tone="error">{result.message}</FormMessage>}
      <TextField
        label="Your password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        hint="So nobody else can delete your account from a phone you left signed in."
        error={result?.fieldErrors.password}
      />
      <Button type="submit" size="lg" disabled={busy} className="self-start">
        {busy ? 'Deleting…' : 'Delete my account and everything in it'}
      </Button>
    </form>
  );
}
