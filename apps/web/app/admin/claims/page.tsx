import { CLAIM_STATUSES, type AdminClaim, type ClaimStatus } from '@booknearbuy/shared';
import { cn, formatAge } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CONTAINER } from '../../../lib/layout';
import { getClaims, getSignedInAccount } from '../../../lib/session';
import { ClaimDecisionForm } from './decision-form';

export const metadata: Metadata = { title: 'Place claims' };
export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<ClaimStatus, string> = {
  pending: 'To check',
  approved: 'Approved',
  rejected: 'Rejected',
};

const KIND_LABEL: Record<string, string> = {
  library: 'Library',
  bookstore: 'Bookshop',
  stall: 'Book stall',
};

export default async function ClaimsPage({ searchParams }: PageProps<'/admin/claims'>) {
  const account = await getSignedInAccount();
  if (!account) redirect('/login?next=/admin/claims');
  if (!account.isAdmin) {
    return (
      <div className={cn(CONTAINER, 'py-14')}>
        <h1 className="font-display text-2xl tracking-tight">Place claims are for editors</h1>
        <p className="mt-3 max-w-prose text-ink-soft">Your account can&rsquo;t open this page.</p>
      </div>
    );
  }
  const raw = (await searchParams).status;
  const status = CLAIM_STATUSES.find((s) => s === raw) ?? 'pending';
  const claims = await getClaims(status);
  const now = new Date();

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <p className="label-caps text-ink-soft">Admin · place claims</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">
        Who may change a place&rsquo;s books and prices
      </h1>
      <p className="mt-3 max-w-prose text-ink-soft">
        Before approving, call the phone number on the place&rsquo;s listing (not one the person
        gave) and ask for them by name. Approving lets them change every offer of that place; a new
        place also appears on the map for families.
      </p>

      <nav aria-label="Claims" className="mt-8 flex flex-wrap gap-x-6 border-b border-rule">
        {CLAIM_STATUSES.map((s) => (
          <Link
            key={s}
            href={s === 'pending' ? '/admin/claims' : `/admin/claims?status=${s}`}
            aria-current={s === status ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 py-2 text-sm font-medium',
              s === status
                ? 'border-accent text-ink'
                : 'border-transparent text-ink-soft hover:text-ink',
            )}
          >
            {STATUS_LABEL[s]}
          </Link>
        ))}
      </nav>

      {!claims ? (
        <p className="mt-6 text-ink-soft">The list is not answering. Try again in a minute.</p>
      ) : claims.length === 0 ? (
        <p className="mt-6 text-ink-soft">
          {status === 'pending' ? 'Nothing to check. Every claim has been decided.' : 'None yet.'}
        </p>
      ) : (
        <ol className="max-w-3xl">
          {claims.map((claim) => (
            <ClaimRow key={claim.id} claim={claim} now={now} />
          ))}
        </ol>
      )}
    </div>
  );
}

function ClaimRow({ claim, now }: { claim: AdminClaim; now: Date }) {
  const place = claim.newPlace;
  return (
    <li className="border-b border-rule py-5">
      <p className="label-caps text-ink-soft">
        {place ? `New ${KIND_LABEL[place.kind]?.toLowerCase() ?? 'place'}` : 'Place on our map'} ·
        sent {formatAge(new Date(claim.createdAt), now)}
      </p>
      <h2 className="mt-1 font-display text-lg">
        {claim.placeName}
        {claim.placeArea && <span className="text-ink-soft"> · {claim.placeArea}</span>}
      </h2>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
        <dt className="text-ink-soft">From</dt>
        <dd>
          {claim.accountName ? `${claim.accountName}, ` : ''}
          {claim.accountEmail} · {claim.role}
        </dd>
        {place && (
          <>
            <dt className="text-ink-soft">Address</dt>
            <dd>
              {place.address}, {place.pincode}
            </dd>
            <dt className="text-ink-soft">Phone</dt>
            <dd>{place.phone ?? 'Not given'}</dd>
            {place.website && (
              <>
                <dt className="text-ink-soft">Website</dt>
                <dd className="break-all">
                  <a
                    href={place.website}
                    rel="noopener nofollow"
                    className="text-accent-ink underline underline-offset-4"
                  >
                    {place.website}
                  </a>
                </dd>
              </>
            )}
            <dt className="text-ink-soft">Position</dt>
            <dd>{place.lat !== null ? 'Shared from the shop' : 'Middle of the PIN code area'}</dd>
          </>
        )}
        {claim.reason && (
          <>
            <dt className="text-ink-soft">Reason</dt>
            <dd>{claim.reason}</dd>
          </>
        )}
      </dl>
      {claim.status === 'pending' && <ClaimDecisionForm claimId={claim.id} />}
    </li>
  );
}
