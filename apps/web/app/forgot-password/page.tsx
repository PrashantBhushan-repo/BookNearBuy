import type { Metadata } from 'next';
import { AccountPage } from '../../components/account/account-page';
import { ForgotForm } from './forgot-form';

export const metadata: Metadata = { title: 'Forgot your password' };

export default function ForgotPasswordPage() {
  return (
    <AccountPage
      title="Forgot your password?"
      intro={
        <p>Type the email you signed up with and we will send a link to set a new password.</p>
      }
    >
      <ForgotForm />
    </AccountPage>
  );
}
