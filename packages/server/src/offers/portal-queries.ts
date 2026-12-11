import type {
  AdminClaim,
  Claim,
  ClaimDecision,
  ClaimRequest,
  ClaimStatus,
  ManagedPlace,
  NewPlace,
  ProviderSummary,
} from '@booknearbuy/shared';
import { newPlaceSchema } from '@booknearbuy/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../db/schema.js';
import { pincodeLocation, providerSlug } from '../providers/provider-queries.js';

type Db = NodePgDatabase<typeof schema>;

const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);

/** Whether this account may manage this place's offers. */
export async function isProviderMember(
  db: Db,
  accountId: string,
  providerId: string,
): Promise<boolean> {
  const result = await db.execute(sql`
    select 1 from provider_members m join providers p on p.id = m.provider_id
    where m.account_id = ${accountId} and m.provider_id = ${providerId} and not p.hidden`);
  return result.rows.length > 0;
}

/** The places an account manages, with how many offers each has and the oldest confirmation. */
export async function managedPlaces(db: Db, accountId: string): Promise<ManagedPlace[]> {
  const result = await db.execute<{
    id: string;
    slug: string;
    name: string;
    kind: ManagedPlace['kind'];
    area: string | null;
    city: string | null;
    role: ManagedPlace['role'];
    offer_count: number;
    oldest: string | Date | null;
  }>(sql`
    select p.id, p.slug, p.name, p.kind, p.area, p.city, m.role,
      (select count(*)::int from offers o where o.provider_id = p.id) as offer_count,
      (select min(o.last_verified_at) from offers o where o.provider_id = p.id) as oldest
    from provider_members m join providers p on p.id = m.provider_id
    where m.account_id = ${accountId} and not p.hidden
    order by p.name`);
  return result.rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    kind: r.kind,
    area: r.area,
    city: r.city,
    role: r.role,
    offerCount: r.offer_count,
    oldestVerifiedAt: iso(r.oldest),
  }));
}

/** Places matching a name, nearest to a PIN code first when one is given. For claiming. */
export async function searchPlacesByName(
  db: Db,
  q: string,
  pincode?: string,
): Promise<Pick<ProviderSummary, 'id' | 'slug' | 'name' | 'kind' | 'area' | 'city'>[]> {
  const centre = pincode ? await pincodeLocation(db, pincode) : null;
  const order = centre
    ? sql`p.location <-> ST_SetSRID(ST_MakePoint(${centre.lng}, ${centre.lat}), 4326)::geography`
    : sql`p.name`;
  const result = await db.execute<{
    id: string;
    slug: string;
    name: string;
    kind: ProviderSummary['kind'];
    area: string | null;
    city: string | null;
  }>(sql`
    select p.id, p.slug, p.name, p.kind, p.area, p.city from providers p
    where not p.hidden and p.name ilike ${`%${q.replace(/[%_\\]/g, '\\$&')}%`}
    order by ${order} nulls last limit 20`);
  return result.rows;
}

interface ClaimRow extends Record<string, unknown> {
  id: string;
  status: ClaimStatus;
  role: string;
  provider_id: string | null;
  place_name: string | null;
  place_area: string | null;
  new_place: unknown;
  reason: string | null;
  created_at: string | Date;
  decided_at: string | Date | null;
  account_email: string;
  account_name: string | null;
}

const CLAIM_SELECT = sql`
  select c.id, c.status, c.role, c.provider_id, p.name as place_name,
    coalesce(p.area, p.city) as place_area, c.new_place, c.reason, c.created_at, c.decided_at,
    a.email as account_email, a.display_name as account_name
  from provider_claims c
  join accounts a on a.id = c.account_id
  left join providers p on p.id = c.provider_id`;

function toClaim(row: ClaimRow): Claim {
  const parsed = row.new_place ? newPlaceSchema.safeParse(row.new_place) : null;
  const newPlace = parsed?.success ? parsed.data : null;
  return {
    id: row.id,
    status: row.status,
    role: row.role,
    providerId: row.provider_id,
    placeName: row.place_name ?? newPlace?.name ?? 'Unknown place',
    placeArea: row.place_area ?? (newPlace ? `PIN ${newPlace.pincode}` : null),
    newPlace,
    reason: row.reason,
    createdAt: iso(row.created_at) ?? '',
    decidedAt: iso(row.decided_at),
  };
}

/** An account's own claims, newest first. */
export async function accountClaims(db: Db, accountId: string): Promise<Claim[]> {
  const result = await db.execute<ClaimRow>(
    sql`${CLAIM_SELECT} where c.account_id = ${accountId} order by c.created_at desc`,
  );
  return result.rows.map(toClaim);
}

/** Claims for editors: pending ones oldest first (fair queue), decided ones newest first. */
export async function listClaims(db: Db, status: ClaimStatus): Promise<AdminClaim[]> {
  const order: SQL =
    status === 'pending' ? sql`c.created_at asc` : sql`c.decided_at desc nulls last`;
  const result = await db.execute<ClaimRow>(
    sql`${CLAIM_SELECT} where c.status = ${status} order by ${order} limit 100`,
  );
  return result.rows.map((row) => ({
    ...toClaim(row),
    accountEmail: row.account_email,
    accountName: row.account_name,
  }));
}

export class ClaimError extends Error {
  constructor(
    message: string,
    readonly code: 'not-found' | 'conflict' | 'bad-request',
  ) {
    super(message);
  }
}

/**
 * Asks to manage a place. A second request for the same place while one is pending returns the
 * pending one; a place you already manage is refused.
 */
export async function createClaim(
  db: Db,
  accountId: string,
  request: ClaimRequest,
): Promise<Claim> {
  if ('providerId' in request) {
    const place = await db.execute(
      sql`select 1 from providers where id = ${request.providerId} and not hidden`,
    );
    if (!place.rows.length) throw new ClaimError('No such place', 'not-found');
    if (await isProviderMember(db, accountId, request.providerId)) {
      throw new ClaimError('You already manage this place', 'conflict');
    }
    const pending = await db.execute<{ id: string }>(sql`
      select id from provider_claims
      where account_id = ${accountId} and provider_id = ${request.providerId} and status = 'pending'`);
    const existing = pending.rows[0]?.id;
    if (existing) return claimOrFail(db, existing);
  }
  const newPlace = 'place' in request ? newPlaceSchema.parse(request.place) : null;
  if (newPlace && !(await pincodeLocation(db, newPlace.pincode))) {
    throw new ClaimError(`We do not know PIN code ${newPlace.pincode}`, 'bad-request');
  }
  const result = await db.execute<{ id: string }>(sql`
    insert into provider_claims (account_id, provider_id, new_place, role)
    values (${accountId}, ${'providerId' in request ? request.providerId : null},
      ${newPlace ? JSON.stringify(newPlace) : null}::jsonb, ${request.role})
    returning id`);
  const id = result.rows[0]?.id;
  if (!id) throw new Error('The claim was not saved');
  return claimOrFail(db, id);
}

/** A claim we have just written or locked: it must be there. */
async function claimOrFail(db: Db, id: string): Promise<Claim> {
  const claim = await claimById(db, id);
  if (!claim) throw new Error(`Claim ${id} disappeared`);
  return claim;
}

export async function claimById(db: Db, id: string): Promise<Claim | null> {
  const result = await db.execute<ClaimRow>(sql`${CLAIM_SELECT} where c.id = ${id}`);
  return result.rows[0] ? toClaim(result.rows[0]) : null;
}

/** Adds a place someone runs to the directory, at their position or their PIN code's centre. */
async function insertPortalPlace(db: Db, claimId: string, place: NewPlace): Promise<string> {
  const centre = await pincodeLocation(db, place.pincode);
  if (!centre) throw new ClaimError(`We do not know PIN code ${place.pincode}`, 'bad-request');
  const lat = place.lat ?? centre.lat;
  const lng = place.lng ?? centre.lng;
  const slug = providerSlug({
    name: place.name,
    area: null,
    city: centre.district,
    sourceRef: `p/${claimId.replace(/-/g, '').slice(0, 10)}`,
  });
  const result = await db.execute<{ id: string }>(sql`
    insert into providers (slug, name, kind, location, address, city, state, pincode, phone,
      website, source, source_ref, source_updated_at, last_verified_at)
    values (${slug}, ${place.name}, ${place.kind},
      ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${place.address},
      ${centre.district}, ${centre.state}, ${place.pincode}, ${place.phone}, ${place.website},
      'portal', ${claimId}, now(), now())
    returning id`);
  const id = result.rows[0]?.id;
  if (!id) throw new Error('The place was not saved');
  return id;
}

/**
 * An editor's decision. Approving makes the account the place's owner (adding the place first
 * when it is new). Runs in one transaction, so a half-approved claim cannot exist.
 */
export async function decideClaim(
  db: Db,
  claimId: string,
  decision: ClaimDecision,
  editorId: string | null,
): Promise<Claim> {
  await db.transaction(async (tx) => {
    const found = await tx.execute<{
      account_id: string;
      provider_id: string | null;
      new_place: unknown;
      status: ClaimStatus;
    }>(sql`select account_id, provider_id, new_place, status from provider_claims
      where id = ${claimId} for update`);
    const claim = found.rows[0];
    if (!claim) throw new ClaimError('No such claim', 'not-found');
    if (claim.status !== 'pending') {
      throw new ClaimError(`This claim was already ${claim.status}`, 'conflict');
    }

    if (decision.decision === 'reject') {
      await tx.execute(sql`update provider_claims set status = 'rejected',
        reason = ${decision.reason}, decided_by = ${editorId}, decided_at = now()
        where id = ${claimId}`);
      return;
    }

    const providerId =
      claim.provider_id ??
      (await insertPortalPlace(
        tx as unknown as Db,
        claimId,
        newPlaceSchema.parse(claim.new_place),
      ));
    await tx.execute(sql`insert into provider_members (account_id, provider_id, role)
      values (${claim.account_id}, ${providerId}, 'owner') on conflict do nothing`);
    await tx.execute(sql`update provider_claims set status = 'approved',
      provider_id = ${providerId}, decided_by = ${editorId}, decided_at = now()
      where id = ${claimId}`);
  });
  return claimOrFail(db, claimId);
}
