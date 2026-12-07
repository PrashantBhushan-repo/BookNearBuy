import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountPage } from '../../../../components/account/account-page';
import { getSignedInAccount } from '../../../../lib/session';
import { ChildForm } from '../child-form';

export const metadata: Metadata = { title: 'Add a child' };

export default async function NewChildPage() {
  if (!(await getSignedInAccount())) redirect('/login?next=/account/children/new');
  return (
    <AccountPage
      eyebrow="Your account"
      title="Add a child"
      intro={
        <p>
          We use this to choose books for their age and the languages they read. We keep nothing
          else about them: no surname, no school, no photo, no exact birthday.
        </p>
      }
    >
      <ChildForm />
    </AccountPage>
  );
}
