import type { Sync } from '@booknearbuy/shared';
import { cn, formatAge } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CONTAINER } from '../../../lib/layout';
import { PROVIDER_KIND_LABEL } from '../../../lib/places';
import { getSignedInAccount, getSyncs } from '../../../lib/session';
import { AddSyncForm, SyncActions } from './sync-forms';

export const metadata: Metadata = { title: 'Partner feeds' };
export const dynamic = 'force-dynamic';

const every = (minutes: number) =>
  minutes % 1440 === 0
    ? minutes === 1440
      ? 'once a day'
      : `every ${minutes / 1440} days`
    : minutes % 60 === 0
      ? minutes === 60
        ? 'every hour'
        : `every ${minutes / 60} hours`
      : `every ${minutes} minutes`;

function lastRun(sync: Sync, now: Date): { text: string; problem: boolean } {
  if (!sync.lastFinishedAt) return { text: 'Not run yet', problem: false };
  const when = formatAge(new Date(sync.lastFinishedAt), now);
  if (sync.lastStatus === 'failed') {
    return { text: `Failed ${when}: ${sync.lastError ?? 'no reason given'}`, problem: true };
  }
  if (sync.lastStatus === 'not-modified') {
    return { text: `Unchanged ${when}; offers confirmed`, problem: false };
  }
  const c = sync.counts;
  const parts = [`${c.seen} items`, `${c.added} added`, `${c.updated} changed`];
  if (c.markedOut) parts.push(`${c.markedOut} no longer listed`);
  if (c.waiting) parts.push(`${c.waiting} books being looked up`);
  if (c.failed) parts.push(`${c.failed} unusable`);
  return { text: `Read ${when}: ${parts.join(' · ')}`, problem: c.failed > 0 };
}

export default async function SyncsPage() {
  const account = await getSignedInAccount();
  if (!account) redirect('/login?next=/admin/syncs');
  if (!account.isAdmin) {
    return (
      <div className={cn(CONTAINER, 'py-14')}>
        <h1 className="font-display text-2xl tracking-tight">Partner feeds are for editors</h1>
        <p className="mt-3 max-w-prose text-ink-soft">Your account can&rsquo;t open this page.</p>
      </div>
    );
  }
  const syncs = await getSyncs();
  const now = new Date();

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <p className="label-caps text-ink-soft">Admin · partner feeds</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">
        Libraries and sellers we read on a schedule
      </h1>
      <p className="mt-3 max-w-prose text-ink-soft">
        Add a feed only with the partner&rsquo;s agreement, and never a site whose terms forbid
        automated reading. Books a feed stops listing are marked out of stock after a complete,
        clean read; offers a place typed in itself are never touched.
      </p>

      {!syncs ? (
        <p className="mt-6 text-ink-soft">The list is not answering. Try again in a minute.</p>
      ) : syncs.length === 0 ? (
        <p className="mt-6 text-ink-soft">No feeds yet. Add the first one below.</p>
      ) : (
        <ul className="mt-6 max-w-3xl border-t border-rule">
          {syncs.map((sync) => {
            const run = lastRun(sync, now);
            return (
              <li key={sync.id} className="flex flex-col gap-2 border-b border-rule py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="font-medium text-ink">
                    <Link
                      href={`/places/${sync.providerSlug}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {sync.providerName}
                    </Link>
                  </p>
                  <p className="text-sm text-ink-soft">
                    {PROVIDER_KIND_LABEL[sync.providerKind]} ·{' '}
                    {sync.format === 'library-holdings' ? 'library holdings' : 'offers feed'} ·{' '}
                    {sync.enabled ? every(sync.intervalMinutes) : 'paused'}
                  </p>
                </div>
                <p className="font-mono text-xs break-all text-ink-soft">{sync.url}</p>
                <p className={cn('text-sm', run.problem ? 'text-sale-ink' : 'text-ink-soft')}>
                  {run.text}
                </p>
                <SyncActions sync={sync} />
              </li>
            );
          })}
        </ul>
      )}

      <section aria-labelledby="add-feed" className="mt-10">
        <h2 id="add-feed" className="font-display text-lg">
          Add a feed
        </h2>
        <div className="mt-3">
          <AddSyncForm />
        </div>
      </section>
    </div>
  );
}
