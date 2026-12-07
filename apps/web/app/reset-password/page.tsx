import { linkTokenSchema } from '@booknearbuy/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountPage, FormMessage } from '../../components/account/account-page';
import { ResetForm } from './reset-form';

export const metadata: Metadata = { title: 'Set a new password' };

export default async function ResetPasswordPage({ searchParams }: PageProps<'/reset-password'>) {
  const token = linkTokenSchema.safeParse((await searchParams).token);
  return (
    <AccountPage title="Set a new password">
      {token.success ? (
        <ResetForm token={token.data} />
      ) : (
        <>
          <FormMessage tone="error">This link is incomplete or has expired.</FormMessage>
          <Link
            href="/forgot-password"
            className="text-sm text-accent-ink underline underline-offset-4"
          >
            Ask for a new link
          </Link>
        </>
      )}
    </AccountPage>
  );
}
