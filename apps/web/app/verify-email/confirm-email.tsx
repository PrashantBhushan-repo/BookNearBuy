'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FormMessage } from '../../components/account/account-page';
import { postAuth } from '../../lib/auth-client';

type State = 'checking' | 'failed';

/** Uses the link once, as soon as the page opens, then goes to the account page. */
export function ConfirmEmail({ token }: { token: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>('checking');
  const [message, setMessage] = useState('');
  // In development React runs effects twice; a link must only be used once.
  const used = useRef(false);

  useEffect(() => {
    if (used.current) return;
    used.current = true;
    void postAuth('verify-email', { token }).then((result) => {
      if (result.ok) {
        router.replace('/account?welcome=1');
        router.refresh();
      } else {
        setMessage(result.message || 'This link is not valid.');
        setState('failed');
      }
    });
  }, [router, token]);

  if (state === 'checking')
    return (
      <p role="status" className="text-base text-ink">
        Confirming your email…
      </p>
    );
  return (
    <>
      <FormMessage tone="error">{message}</FormMessage>
      <p className="text-sm text-ink-soft">
        Links work once and for 24 hours.{' '}
        <Link href="/login" className="text-accent-ink underline underline-offset-4">
          Sign in
        </Link>{' '}
        and we will offer to send a new one.
      </p>
    </>
  );
}
