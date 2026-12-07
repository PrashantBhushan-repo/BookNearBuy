import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountPage } from '../../components/account/account-page';

export const metadata: Metadata = { title: 'Account deleted' };

export default function AccountDeletedPage() {
  return (
    <AccountPage
      title="Your account is deleted"
      intro={
        <p>
          Your account, your children&rsquo;s profiles and your consents are gone. We sent one last
          email to confirm it.
        </p>
      }
    >
      <Link href="/" className="text-sm text-accent-ink underline underline-offset-4">
        Back to the books
      </Link>
    </AccountPage>
  );
}
