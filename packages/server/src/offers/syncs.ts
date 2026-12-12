import type { ProviderKind, Sync, SyncCounts, SyncCreate, SyncFormat } from '@booknearbuy/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../db/schema.js';
import { providerSlug } from '../providers/provider-queries.js';

type Db = NodePgDatabase<typeof schema>;

export class SyncError extends Error {
  constructor(
    message: string,
    readonly code: 'not-found' | 'conflict',
  ) {
    super(message);
  }
}

interface SyncRecord extends Record<string, unknown> {
  id: string;
  provider_id: string;
  provider_name: string;
  provider_slug: string;
  provider_kind: ProviderKind;
  format: SyncFormat;
  url: string;
  interval_minutes: number;
  enabled: boolean;
  last_status: Sync['lastStatus'];
  last_error: string | null;
  last_started_at: string | Date | null;
  last_finished_at: string | Date | null;
  next_run_at: string | Date;
  seen: number;
  added: number;
  updated: number;
  marked_out: number;
  waiting: number;
  failed: number;
  etag: string | null;
}

const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);

const toSync = (r: SyncRecord): Sync => ({
  id: r.id,
  providerId: r.provider_id,
  providerName: r.provider_name,
  providerSlug: r.provider_slug,
  providerKind: r.provider_kind,
  format: r.format,
  url: r.url,
  intervalMinutes: r.interval_minutes,
  enabled: r.enabled,
  lastStatus: r.last_status,
  lastError: r.last_error,
  lastStartedAt: iso(r.last_started_at),
  lastFinishedAt: iso(r.last_finished_at),
  nextRunAt: new Date(r.next_run_at).toISOString(),
  counts: {
    seen: r.seen,
    added: r.added,
    updated: r.updated,
    markedOut: r.marked_out,
    waiting: r.waiting,
    failed: r.failed,
  },
});

const SELECT = sql`
  select s.id, s.provider_id, p.name as provider_name, p.slug as provider_slug,
    p.kind as provider_kind, s.format, s.url, s.interval_minutes, s.enabled, s.last_status,
    s.last_error, s.last_started_at, s.last_finished_at, s.next_run_at, s.seen, s.added,
    s.updated, s.marked_out, s.waiting, s.failed, s.etag
  from provider_syncs s join providers p on p.id = s.provider_id`;

export async function listSyncs(db: Db): Promise<Sync[]> {
  const result = await db.execute<SyncRecord>(sql`${SELECT} order by p.name, s.created_at`);
  return result.rows.map(toSync);
}

export async function getSync(
  db: Db,
  id: string,
): Promise<(Sync & { etag: string | null }) | null> {
  const result = await db.execute<SyncRecord>(sql`${SELECT} where s.id = ${id}`);
  const row = result.rows[0];
  return row ? { ...toSync(row), etag: row.etag } : null;
}

/** An online seller or rental service has no address: no location, just its website. */
async function insertOnlinePlace(
  db: Db,
  place: NonNullable<SyncCreate['newPlace']>,
  ref: string,
): Promise<string> {
  const slug = providerSlug({ name: place.name, area: null, city: null, sourceRef: `s/${ref}` });
  const result = await db.execute<{ id: string }>(sql`
    insert into providers (slug, name, kind, website, source, source_ref, source_updated_at,
      last_verified_at)
    values (${slug}, ${place.name}, ${place.kind}, ${place.website}, 'partner', ${ref}, now(), now())
    returning id`);
  const id = result.rows[0]?.id;
  if (!id) throw new Error('The online place was not saved');
  return id;
}

/** Adds a feed to an existing place (by slug) or to a new online one. Runs soon after. */
export async function createSync(db: Db, input: SyncCreate): Promise<Sync> {
  let providerId: string;
  if (input.placeSlug) {
    const place = await db.execute<{ id: string }>(
      sql`select id from providers where slug = ${input.placeSlug}`,
    );
    const id = place.rows[0]?.id;
    if (!id)
      throw new SyncError(`No place with the address /places/${input.placeSlug}`, 'not-found');
    providerId = id;
  } else if (input.newPlace) {
    const ref = Buffer.from(input.url).toString('base64url').slice(-12).toLowerCase();
    providerId = await insertOnlinePlace(db, input.newPlace, ref);
  } else {
    throw new SyncError('Give a place', 'not-found');
  }
  const inserted = await db.execute<{ id: string }>(sql`
    insert into provider_syncs (provider_id, format, url, interval_minutes)
    values (${providerId}, ${input.format}, ${input.url}, ${input.intervalMinutes})
    on conflict (provider_id, url) do nothing
    returning id`);
  const id = inserted.rows[0]?.id;
  if (!id) throw new SyncError('This place already has a sync for that address', 'conflict');
  const sync = await getSync(db, id);
  if (!sync) throw new Error('The sync was not saved');
  return sync;
}

export async function setSyncEnabled(db: Db, id: string, enabled: boolean): Promise<boolean> {
  const result = await db.execute(sql`
    update provider_syncs set enabled = ${enabled},
      next_run_at = case when ${enabled} then least(next_run_at, now()) else next_run_at end
    where id = ${id}`);
  return (result.rowCount ?? 0) > 0;
}

/** "Run now": due at once; the scheduler picks it up within a minute, or the caller queues it. */
export async function makeSyncDue(db: Db, id: string): Promise<boolean> {
  const result = await db.execute(
    sql`update provider_syncs set next_run_at = now() where id = ${id} and enabled`,
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Claims the feeds that are due and moves each one's next run forward, in one statement.
 * `for update skip locked` lets several workers run this at once without claiming the same feed.
 */
export async function claimDueSyncs(db: Db, now: Date, limit = 50): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    update provider_syncs s
    set next_run_at = ${now.toISOString()}::timestamptz + make_interval(mins => s.interval_minutes)
    where s.id in (
      select id from provider_syncs
      where enabled and next_run_at <= ${now.toISOString()}::timestamptz
      order by next_run_at
      limit ${limit}
      for update skip locked)
    returning s.id`);
  return result.rows.map((r) => r.id);
}

export async function markSyncStarted(db: Db, id: string, at: Date): Promise<void> {
  await db.execute(
    sql`update provider_syncs set last_started_at = ${at.toISOString()}::timestamptz where id = ${id}`,
  );
}

export async function finishSync(
  db: Db,
  id: string,
  result: {
    status: 'ok' | 'not-modified' | 'failed';
    error?: string | null;
    etag?: string | null;
    counts?: SyncCounts;
  },
): Promise<void> {
  const c = result.counts;
  await db.execute(sql`
    update provider_syncs set last_status = ${result.status},
      last_error = ${result.error ?? null},
      etag = case when ${result.status} = 'ok' then ${result.etag ?? null} else etag end,
      seen = coalesce(${c?.seen ?? null}::int, seen),
      added = coalesce(${c?.added ?? null}::int, added),
      updated = coalesce(${c?.updated ?? null}::int, updated),
      marked_out = coalesce(${c?.markedOut ?? null}::int, marked_out),
      waiting = coalesce(${c?.waiting ?? null}::int, waiting),
      failed = coalesce(${c?.failed ?? null}::int, failed),
      last_finished_at = now()
    where id = ${id}`);
  // An online place added with its feed has nothing to check but the feed: a good read is its
  // check. Places from other sources (an OpenStreetMap library) keep their own date, since a
  // holdings feed says nothing about the address or hours.
  if (result.status !== 'failed') {
    await db.execute(sql`
      update providers p set last_verified_at = now()
      from provider_syncs s
      where s.id = ${id} and p.id = s.provider_id and p.source = 'partner'`);
  }
}

/** The feed answered "not modified": every offer it gave us before is confirmed as of now. */
export async function confirmSyncedOffers(db: Db, providerId: string, at: Date): Promise<number> {
  const result = await db.execute(sql`
    update offers set last_verified_at = ${at.toISOString()}::timestamptz, updated_at = now()
    where provider_id = ${providerId} and source = 'sync'`);
  return result.rowCount ?? 0;
}
