import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountPage, FormMessage } from '../../components/account/account-page';
import { SignOutButton } from '../../components/account/sign-out-button';
import { getSignedInAccount } from '../../lib/session';

export const metadata: Metadata = { title: 'Your account' };
export const dynamic = 'force-dynamic';

const joined = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(iso),
  );

export default async function AccountHomePage({ searchParams }: PageProps<'/account'>) {
  const account = await getSignedInAccount();
  if (!account) redirect('/login?next=/account');
  const params = await searchParams;

  return (
    <AccountPage
      eyebrow="Your account"
      title={account.displayName ? `Hello, ${account.displayName}` : 'Your account'}
    >
      {params.welcome && (
        <FormMessage tone="notice">Your email is confirmed. Welcome to BookNearBuy.</FormMessage>
      )}
      {params.reset && (
        <FormMessage tone="notice">
          Your new password is saved. Other devices have been signed out.
        </FormMessage>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-y border-rule py-5 text-sm">
        <dt className="text-ink-soft">Email</dt>
        <dd className="break-all">{account.email}</dd>
        <dt className="text-ink-soft">Confirmed</dt>
        <dd>{account.emailVerified ? 'Yes' : 'Not yet'}</dd>
        <dt className="text-ink-soft">Joined</dt>
        <dd>{joined(account.createdAt)}</dd>
      </dl>

      <section aria-labelledby="children" className="mt-8">
        <h2 id="children" className="font-display text-lg">
          Your children
        </h2>
        <p className="mt-2 text-sm text-ink-soft">
          Children&rsquo;s profiles come next: a name or nickname, their age or class and the books
          they like, so shelves fit each child. You will choose what is saved, and can delete it at
          any time.
        </p>
      </section>

      <div className="mt-10">
        <SignOutButton />
      </div>
    </AccountPage>
  );
}
