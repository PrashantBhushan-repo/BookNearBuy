import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AccountPage } from '../../../components/account/account-page';
import { getSignedInAccount } from '../../../lib/session';
import { DeleteAccountForm } from './delete-form';

export const metadata: Metadata = { title: 'Delete your account' };

export default async function DeleteAccountPage() {
  if (!(await getSignedInAccount())) redirect('/login?next=/account/delete');
  return (
    <AccountPage
      eyebrow="Your account"
      title="Delete your account"
      intro={
        <>
          <p>
            This deletes your account, every child&rsquo;s profile and every consent you gave,
            straight away. It cannot be undone. Searching books still works without an account.
          </p>
          <p className="mt-3">
            Want a copy first?{' '}
            <a
              href="/api/v1/account/export"
              download
              className="text-accent-ink underline underline-offset-4"
            >
              Download your data
            </a>
            . Or{' '}
            <Link href="/account" className="text-accent-ink underline underline-offset-4">
              go back
            </Link>
            .
          </p>
        </>
      }
    >
      <DeleteAccountForm />
    </AccountPage>
  );
}
