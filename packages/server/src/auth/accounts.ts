import type { Account } from '@booknearbuy/shared';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema.js';
import { emailKey, hashToken, newSecretToken } from './secrets.js';

type Db = NodePgDatabase<typeof schema>;
export type AccountRow = typeof schema.accounts.$inferSelect;
export type EmailTokenPurpose = 'verify-email' | 'reset-password';

/** How long things last. A session slides forward while it is used (see touchSession). */
export const SESSION_DAYS = 30;
export const EMAIL_TOKEN_MINUTES: Record<EmailTokenPurpose, number> = {
  'verify-email': 24 * 60,
  'reset-password': 30,
};

const days = (n: number) => n * 86_400_000;
const minutes = (n: number) => n * 60_000;

export function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    emailVerified: row.emailVerifiedAt !== null,
    adultCheck: row.adultCheck as Account['adultCheck'],
    isAdmin: row.isAdmin,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Null when the address already has an account (the caller must not reveal that). */
export async function createAccount(
  db: Db,
  input: { email: string; passwordHash: string; displayName?: string; termsVersion: string },
): Promise<AccountRow | null> {
  const [row] = await db
    .insert(schema.accounts)
    .values({
      email: input.email.trim(),
      emailKey: emailKey(input.email),
      passwordHash: input.passwordHash,
      displayName: input.displayName ?? null,
      adultDeclaredAt: new Date(),
      termsVersion: input.termsVersion,
    })
    .onConflictDoNothing({ target: schema.accounts.emailKey })
    .returning();
  return row ?? null;
}

export async function findAccountByEmail(db: Db, email: string): Promise<AccountRow | null> {
  const [row] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.emailKey, emailKey(email)));
  return row ?? null;
}

export async function findAccountById(db: Db, id: string): Promise<AccountRow | null> {
  const [row] = await db.select().from(schema.accounts).where(eq(schema.accounts.id, id));
  return row ?? null;
}

export async function markEmailVerified(db: Db, accountId: string): Promise<void> {
  await db
    .update(schema.accounts)
    .set({
      emailVerifiedAt: sql`coalesce(${schema.accounts.emailVerifiedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(eq(schema.accounts.id, accountId));
}

export async function setPasswordHash(
  db: Db,
  accountId: string,
  passwordHash: string,
): Promise<void> {
  await db
    .update(schema.accounts)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(schema.accounts.id, accountId));
}

export async function recordLogin(db: Db, accountId: string): Promise<void> {
  await db
    .update(schema.accounts)
    .set({ lastLoginAt: new Date() })
    .where(eq(schema.accounts.id, accountId));
}

// ---------------------------------------------------------------------------------------------
// Sessions

/** Returns the token for the cookie. Only its hash is stored. */
export async function createSession(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const { token, tokenHash } = newSecretToken();
  const expiresAt = new Date(now.getTime() + days(SESSION_DAYS));
  await db.insert(schema.sessions).values({ accountId, tokenHash, expiresAt, lastSeenAt: now });
  return { token, expiresAt };
}

/** The signed-in account for a cookie token, or null if it is unknown or expired. */
export async function findSessionAccount(
  db: Db,
  token: string,
  now = new Date(),
): Promise<{ account: AccountRow; sessionId: string; lastSeenAt: Date } | null> {
  const [row] = await db
    .select({
      account: schema.accounts,
      sessionId: schema.sessions.id,
      lastSeenAt: schema.sessions.lastSeenAt,
    })
    .from(schema.sessions)
    .innerJoin(schema.accounts, eq(schema.accounts.id, schema.sessions.accountId))
    .where(
      and(eq(schema.sessions.tokenHash, hashToken(token)), gt(schema.sessions.expiresAt, now)),
    );
  return row ?? null;
}

/**
 * Keeps an active session alive for another SESSION_DAYS. Written at most once an hour, so
 * browsing does not turn every page view into a database write.
 */
export async function touchSession(
  db: Db,
  sessionId: string,
  lastSeenAt: Date,
  now = new Date(),
): Promise<void> {
  if (now.getTime() - lastSeenAt.getTime() < 3_600_000) return;
  await db
    .update(schema.sessions)
    .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + days(SESSION_DAYS)) })
    .where(eq(schema.sessions.id, sessionId));
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(token)));
}

/** Signs the account out everywhere, e.g. after a password reset. */
export async function deleteAllSessions(db: Db, accountId: string): Promise<void> {
  await db.delete(schema.sessions).where(eq(schema.sessions.accountId, accountId));
}

export async function deleteExpiredSessions(db: Db, now = new Date()): Promise<number> {
  const rows = await db
    .delete(schema.sessions)
    .where(lt(schema.sessions.expiresAt, now))
    .returning({ id: schema.sessions.id });
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// One-time email links

/** A fresh link token. Older unused links for the same purpose stop working. */
export async function createEmailToken(
  db: Db,
  accountId: string,
  purpose: EmailTokenPurpose,
  now = new Date(),
): Promise<string> {
  const { token, tokenHash } = newSecretToken();
  await db.transaction(async (tx) => {
    await tx
      .update(schema.emailTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(schema.emailTokens.accountId, accountId),
          eq(schema.emailTokens.purpose, purpose),
          isNull(schema.emailTokens.usedAt),
        ),
      );
    await tx.insert(schema.emailTokens).values({
      accountId,
      purpose,
      tokenHash,
      expiresAt: new Date(now.getTime() + minutes(EMAIL_TOKEN_MINUTES[purpose])),
    });
  });
  return token;
}

/**
 * Uses a link once. The single UPDATE ... WHERE used_at IS NULL means two clicks at the same
 * moment cannot both succeed. Returns the account id, or null if the link is unknown, used,
 * expired or for another purpose.
 */
export async function consumeEmailToken(
  db: Db,
  token: string,
  purpose: EmailTokenPurpose,
  now = new Date(),
): Promise<string | null> {
  const [row] = await db
    .update(schema.emailTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(schema.emailTokens.tokenHash, hashToken(token)),
        eq(schema.emailTokens.purpose, purpose),
        isNull(schema.emailTokens.usedAt),
        gt(schema.emailTokens.expiresAt, now),
      ),
    )
    .returning({ accountId: schema.emailTokens.accountId });
  return row?.accountId ?? null;
}
