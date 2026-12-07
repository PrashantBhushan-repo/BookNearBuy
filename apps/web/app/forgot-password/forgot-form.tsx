'use client';

import { Button, TextField } from '@booknearbuy/ui';
import { useState, type FormEvent } from 'react';
import { FormMessage } from '../../components/account/account-page';
import { postAuth, type AuthResult } from '../../lib/auth-client';

export function ForgotForm() {
  const [result, setResult] = useState<AuthResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setResult(
      await postAuth('forgot-password', {
        email: String(new FormData(event.currentTarget).get('email') ?? ''),
      }),
    );
    setBusy(false);
  }

  if (result?.ok) {
    return (
      <FormMessage tone="notice">
        If that address has an account, a link to set a new password is on its way. It works for 30
        minutes.
      </FormMessage>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {result && <FormMessage tone="error">{result.message}</FormMessage>}
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        error={result?.fieldErrors.email}
      />
      <Button type="submit" size="lg" disabled={busy} className="self-start">
        {busy ? 'Sending…' : 'Send the link'}
      </Button>
    </form>
  );
}
