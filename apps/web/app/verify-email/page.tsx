import { linkTokenSchema } from '@booknearbuy/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountPage, FormMessage } from '../../components/account/account-page';
import { ConfirmEmail } from './confirm-email';

export const metadata: Metadata = { title: 'Confirm your email' };

export default async function VerifyEmailPage({ searchParams }: PageProps<'/verify-email'>) {
  const token = linkTokenSchema.safeParse((await searchParams).token);
  return (
    <AccountPage title="Confirm your email">
      {token.success ? (
        <ConfirmEmail token={token.data} />
      ) : (
        <>
          <FormMessage tone="error">
            This link is incomplete. Copy the whole link from the email.
          </FormMessage>
          <Link href="/login" className="text-sm text-accent-ink underline underline-offset-4">
            Go to sign in
          </Link>
        </>
      )}
    </AccountPage>
  );
}
