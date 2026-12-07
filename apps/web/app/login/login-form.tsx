'use client';

import { Button, TextField } from '@booknearbuy/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormMessage } from '../../components/account/account-page';
import { postAuth, type AuthResult } from '../../lib/auth-client';

/** Only same-site paths, so a link cannot send a parent to another website after sign-in. */
const safeNext = (next: string | null) => (next && /^\/(?!\/)/.test(next) ? next : '/account');

export function LoginForm({ next }: { next: string | null }) {
  const router = useRouter();
  const [result, setResult] = useState<AuthResult | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const answer = await postAuth('login', { email, password: String(form.get('password') ?? '') });
    setBusy(false);
    setResult(answer);
    if (answer.ok) {
      router.replace(safeNext(next));
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {result && !result.ok && (
        <FormMessage tone="error">
          {result.message}
          {result.code === 'email-not-verified' && !resent && (
            <>
              {' '}
              <button
                type="button"
                className="text-accent-ink underline underline-offset-4"
                onClick={async () => {
                  await postAuth('resend-verification', { email });
                  setResent(true);
                }}
              >
                Send the link again
              </button>
            </>
          )}
          {resent && ' A new link is on its way.'}
        </FormMessage>
      )}
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={result?.fieldErrors.email}
      />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={result?.fieldErrors.password}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <Link
          href="/forgot-password"
          className="text-sm text-accent-ink underline underline-offset-4"
        >
          Forgot your password?
        </Link>
      </div>
      <p className="text-sm text-ink-soft">
        New here?{' '}
        <Link href="/signup" className="text-accent-ink underline underline-offset-4">
          Create a parent account
        </Link>
      </p>
    </form>
  );
}
