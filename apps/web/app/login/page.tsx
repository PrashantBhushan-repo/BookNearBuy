import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountPage } from '../../components/account/account-page';
import { getSignedInAccount } from '../../lib/session';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  if (await getSignedInAccount()) redirect('/account');
  const next = (await searchParams).next;
  return (
    <AccountPage
      title="Sign in"
      intro={<p>Welcome back. Sign in to see your children&rsquo;s shelves.</p>}
    >
      <LoginForm next={typeof next === 'string' ? next : null} />
    </AccountPage>
  );
}
