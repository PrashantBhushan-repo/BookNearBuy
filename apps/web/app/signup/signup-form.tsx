'use client';

import { PASSWORD_MIN } from '@booknearbuy/shared';
import { Button, CheckboxField, TextField } from '@booknearbuy/ui';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { FormMessage } from '../../components/account/account-page';
import { postAuth, type AuthResult } from '../../lib/auth-client';

export function SignupForm() {
  const [result, setResult] = useState<AuthResult | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '');
    setBusy(true);
    const answer = await postAuth('signup', {
      email,
      password: String(form.get('password') ?? ''),
      displayName: String(form.get('displayName') ?? '').trim() || undefined,
      confirmAdult: form.get('confirmAdult') === 'on',
      acceptTerms: form.get('acceptTerms') === 'on',
    });
    setBusy(false);
    setResult(answer);
    if (answer.ok) setSentTo(email);
  }

  if (sentTo) return <CheckYourEmail email={sentTo} />;

  const errors = result?.fieldErrors ?? {};
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {result && !result.ok && <FormMessage tone="error">{result.message}</FormMessage>}
      <TextField
        label="Your first name"
        name="displayName"
        autoComplete="given-name"
        hint="Optional. We use it in emails to you."
        error={errors.displayName}
      />
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        error={errors.email}
      />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN}
        hint={`At least ${PASSWORD_MIN} characters. A short sentence is easy to remember and hard to guess.`}
        error={errors.password}
      />
      <div className="flex flex-col gap-1 border-t border-rule pt-4">
        <CheckboxField
          name="confirmAdult"
          label="I am 18 or over, and the parent or guardian of the children I will add."
          error={errors.confirmAdult}
        />
        <CheckboxField
          name="acceptTerms"
          label={
            <>
              I have read the{' '}
              <Link href="/privacy" className="text-accent-ink underline underline-offset-4">
                privacy notice
              </Link>{' '}
              and accept the terms.
            </>
          }
          error={errors.acceptTerms}
        />
      </div>
      <Button type="submit" size="lg" disabled={busy} className="self-start">
        {busy ? 'Creating your account…' : 'Create account'}
      </Button>
      <p className="text-sm text-ink-soft">
        Already have an account?{' '}
        <Link href="/login" className="text-accent-ink underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </form>
  );
}

function CheckYourEmail({ email }: { email: string }) {
  const [resent, setResent] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <FormMessage tone="notice">
        We sent a link to <strong className="font-semibold">{email}</strong>. Open it to confirm
        your address; it works for 24 hours.
      </FormMessage>
      <p className="text-sm text-ink-soft">
        Nothing there? Check your spam folder, or{' '}
        <button
          type="button"
          className="text-accent-ink underline underline-offset-4"
          onClick={async () => {
            await postAuth('resend-verification', { email });
            setResent(true);
          }}
        >
          send the link again
        </button>
        .
      </p>
      {resent && (
        <p role="status" className="text-sm text-ink">
          A new link is on its way. The older one no longer works.
        </p>
      )}
    </div>
  );
}
