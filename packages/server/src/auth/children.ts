import {
  CHILD_PROFILE_CONSENT_VERSION,
  MAX_CHILDREN,
  readingAgeOf,
  type AccountExport,
  type Child,
  type ChildInput,
} from '@booknearbuy/shared';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';
import { accountClaims, managedPlaces } from '../offers/portal-queries.js';
import { toAccount } from './accounts.js';

type Db = NodePgDatabase<typeof schema>;
type ChildRow = typeof schema.childProfiles.$inferSelect;

export function toChild(row: ChildRow, now = new Date()): Child {
  return {
    id: row.id,
    nickname: row.nickname,
    birthYear: row.birthYear,
    schoolClass: row.schoolClass,
    schoolBoard: row.schoolBoard as Child['schoolBoard'],
    readingLevel: row.readingLevel as Child['readingLevel'],
    languages: row.languages,
    interests: row.interests as Child['interests'],
    age: readingAgeOf(row, now),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listChildren(db: Db, accountId: string): Promise<Child[]> {
  const rows = await db
    .select()
    .from(schema.childProfiles)
    .where(eq(schema.childProfiles.accountId, accountId))
    .orderBy(asc(schema.childProfiles.createdAt));
  return rows.map((row) => toChild(row));
}

/** One of this parent's children, or null: another family's child id is simply "not found". */
export async function findChild(db: Db, accountId: string, childId: string): Promise<Child | null> {
  const [row] = await db
    .select()
    .from(schema.childProfiles)
    .where(
      and(eq(schema.childProfiles.id, childId), eq(schema.childProfiles.accountId, accountId)),
    );
  return row ? toChild(row) : null;
}

export class TooManyChildren extends Error {}

/**
 * Saves the profile and the parent's consent together, in one transaction: there is never a
 * child profile without the consent that allowed it.
 */
export async function createChild(db: Db, accountId: string, input: ChildInput): Promise<Child> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ n: count() })
      .from(schema.childProfiles)
      .where(eq(schema.childProfiles.accountId, accountId));
    if ((existing?.n ?? 0) >= MAX_CHILDREN) throw new TooManyChildren();

    const [row] = await tx
      .insert(schema.childProfiles)
      .values({ accountId, ...input })
      .returning();
    if (!row) throw new Error('Could not save the child profile');
    await tx.insert(schema.consents).values({
      accountId,
      childId: row.id,
      purpose: 'child-profile',
      version: CHILD_PROFILE_CONSENT_VERSION,
    });
    return toChild(row);
  });
}

export async function updateChild(
  db: Db,
  accountId: string,
  childId: string,
  input: ChildInput,
): Promise<Child | null> {
  const [row] = await db
    .update(schema.childProfiles)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(schema.childProfiles.id, childId), eq(schema.childProfiles.accountId, accountId)))
    .returning();
  return row ? toChild(row) : null;
}

/**
 * Deleting a profile is how a parent withdraws consent for it: the profile goes, and with it
 * the consent record that only existed to allow it.
 */
export async function deleteChild(db: Db, accountId: string, childId: string): Promise<boolean> {
  const rows = await db
    .delete(schema.childProfiles)
    .where(and(eq(schema.childProfiles.id, childId), eq(schema.childProfiles.accountId, accountId)))
    .returning({ id: schema.childProfiles.id });
  return rows.length > 0;
}

/** Everything we keep about this parent, in one readable file. */
export async function exportAccount(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<AccountExport | null> {
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId));
  if (!account) return null;
  const children = await listChildren(db, accountId);
  const consentRows = await db
    .select({ consent: schema.consents, nickname: schema.childProfiles.nickname })
    .from(schema.consents)
    .leftJoin(schema.childProfiles, eq(schema.childProfiles.id, schema.consents.childId))
    .where(eq(schema.consents.accountId, accountId))
    .orderBy(asc(schema.consents.givenAt));
  const [sessions] = await db
    .select({ n: count() })
    .from(schema.sessions)
    .where(
      and(eq(schema.sessions.accountId, accountId), sql`${schema.sessions.expiresAt} > now()`),
    );

  return {
    exportedAt: now.toISOString(),
    account: {
      ...toAccount(account),
      adultDeclaredAt: account.adultDeclaredAt.toISOString(),
      termsVersion: account.termsVersion,
      lastLoginAt: account.lastLoginAt?.toISOString() ?? null,
    },
    children,
    consents: consentRows.map(({ consent, nickname }) => ({
      purpose: consent.purpose,
      childNickname: nickname,
      version: consent.version,
      givenAt: consent.givenAt.toISOString(),
      withdrawnAt: consent.withdrawnAt?.toISOString() ?? null,
    })),
    activeSessions: sessions?.n ?? 0,
    managedPlaces: (await managedPlaces(db, accountId)).map((p) => ({
      name: p.name,
      role: p.role,
    })),
    placeClaims: await accountClaims(db, accountId),
  };
}

/**
 * Deletes the account and, through ON DELETE CASCADE, every child profile, consent, session
 * and email link that belongs to it. Nothing is kept.
 */
export async function deleteAccount(db: Db, accountId: string): Promise<void> {
  await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
}
