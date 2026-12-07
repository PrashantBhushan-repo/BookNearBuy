import { MAX_CHILDREN } from '@booknearbuy/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AccountPage, FormMessage } from '../../components/account/account-page';
import { SignOutButton } from '../../components/account/sign-out-button';
import { getChildren, getSignedInAccount } from '../../lib/session';

export const metadata: Metadata = { title: 'Your account' };
export const dynamic = 'force-dynamic';

const joined = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(iso),
  );

export default async function AccountHomePage({ searchParams }: PageProps<'/account'>) {
  const account = await getSignedInAccount();
  if (!account) redirect('/login?next=/account');
  const children = await getChildren();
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
        {children === null ? (
          <p className="mt-2 text-sm text-ink-soft">
            Your children&rsquo;s profiles could not be loaded. Try again in a minute.
          </p>
        ) : children.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">
            Add a child to see shelves chosen for their age and languages. You decide what is kept,
            and can delete it at any time.
          </p>
        ) : (
          <ul className="mt-3 border-t border-rule">
            {children.map((child) => (
              <li
                key={child.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-rule py-3"
              >
                <div>
                  <Link
                    href={`/account/children/${child.id}`}
                    className="font-display text-base text-ink hover:underline hover:underline-offset-4"
                  >
                    Books for {child.nickname}
                  </Link>
                  <p className="text-sm text-ink-soft">
                    {child.age.from === child.age.to
                      ? `Age ${child.age.from}`
                      : `Ages ${child.age.from} to ${child.age.to}`}
                    {child.schoolClass ? ` · Class ${child.schoolClass}` : ''}
                  </p>
                </div>
                <Link
                  href={`/account/children/${child.id}/edit`}
                  className="text-sm text-accent-ink underline underline-offset-4"
                >
                  Edit
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(children?.length ?? 0) < MAX_CHILDREN && (
          <Link
            href="/account/children/new"
            className="mt-4 inline-flex h-10 items-center rounded-sm border border-rule-strong px-4 text-sm font-medium text-ink hover:bg-sunk"
          >
            Add a child
          </Link>
        )}
      </section>

      <section aria-labelledby="your-data" className="mt-10">
        <h2 id="your-data" className="font-display text-lg">
          Your data
        </h2>
        <p className="mt-2 text-sm text-ink-soft">See everything we keep, or remove all of it.</p>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <a
            href="/api/v1/account/export"
            download
            className="text-accent-ink underline underline-offset-4"
          >
            Download my data
          </a>
          <Link href="/account/delete" className="text-accent-ink underline underline-offset-4">
            Delete my account
          </Link>
        </div>
      </section>

      {account.isAdmin && (
        <section aria-labelledby="editing" className="mt-10">
          <h2 id="editing" className="font-display text-lg">
            Editing
          </h2>
          <p className="mt-2 text-sm text-ink-soft">
            You are an editor. Check reading ages and hide books that are not right for children.
          </p>
          <Link
            href="/admin/review"
            className="mt-3 inline-block text-sm text-accent-ink underline underline-offset-4"
          >
            Open book review
          </Link>
        </section>
      )}

      <div className="mt-10">
        <SignOutButton />
      </div>
    </AccountPage>
  );
}
