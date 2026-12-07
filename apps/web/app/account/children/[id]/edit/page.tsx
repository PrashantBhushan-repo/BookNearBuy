import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountPage } from '../../../../../components/account/account-page';
import { getChild, getSignedInAccount } from '../../../../../lib/session';
import { ChildForm } from '../../child-form';
import { DeleteChild } from './delete-child';

export const metadata: Metadata = { title: 'Edit profile' };

export default async function EditChildPage({ params }: PageProps<'/account/children/[id]/edit'>) {
  const { id } = await params;
  if (!(await getSignedInAccount())) redirect(`/login?next=/account/children/${id}/edit`);
  const child = await getChild(id);
  if (!child) notFound();
  return (
    <AccountPage eyebrow="Your account" title={`Edit ${child.nickname}'s profile`}>
      <ChildForm child={child} />
      <section aria-labelledby="remove" className="mt-12 border-t border-rule pt-6">
        <h2 id="remove" className="font-display text-lg">
          Remove this profile
        </h2>
        <p className="mt-2 mb-4 text-sm text-ink-soft">
          Deleting the profile also withdraws your consent for it. You can add {child.nickname}{' '}
          again later.
        </p>
        <DeleteChild id={child.id} nickname={child.nickname} />
      </section>
    </AccountPage>
  );
}
