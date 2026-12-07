'use client';

import { PASSWORD_MIN } from '@booknearbuy/shared';
import { Button, TextField } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormMessage } from '../../components/account/account-page';
import { postAuth, type AuthResult } from '../../lib/auth-client';

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const [result, setResult] = useState<AuthResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const answer = await postAuth('reset-password', {
      token,
      password: String(new FormData(event.currentTarget).get('password') ?? ''),
    });
    setBusy(false);
    setResult(answer);
    if (answer.ok) {
      router.replace('/account?reset=1');
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {result && !result.ok && <FormMessage tone="error">{result.message}</FormMessage>}
      <TextField
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN}
        hint={`At least ${PASSWORD_MIN} characters. This signs you out on every other device.`}
        error={result?.fieldErrors.password}
      />
      <Button type="submit" size="lg" disabled={busy} className="self-start">
        {busy ? 'Saving…' : 'Save new password'}
      </Button>
    </form>
  );
}
