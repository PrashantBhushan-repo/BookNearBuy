import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountPage } from '../../components/account/account-page';
import { getSignedInAccount } from '../../lib/session';
import { SignupForm } from './signup-form';

export const metadata: Metadata = { title: 'Create a parent account' };

export default async function SignupPage() {
  if (await getSignedInAccount()) redirect('/account');
  return (
    <AccountPage
      eyebrow="For parents and guardians"
      title="Create a parent account"
      intro={
        <p>
          Accounts belong to a parent or guardian. You add your children afterwards, and nothing
          about them is saved until you agree to it. Searching and browsing work without an account.
        </p>
      }
    >
      <SignupForm />
    </AccountPage>
  );
}
