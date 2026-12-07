import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  consumeEmailToken,
  createAccount,
  createEmailToken,
  createSession,
  deleteAllSessions,
  deleteExpiredSessions,
  findAccountByEmail,
  findSessionAccount,
  touchSession,
} from '../src/auth/accounts.js';
import {
  hashPassword,
  hashToken,
  newSecretToken,
  passwordCheckForUnknownEmail,
  verifyPassword,
} from '../src/auth/secrets.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { startPostgres } from '../src/testing/index.js';

describe('secrets', () => {
  it('hashes passwords with Argon2id and checks them', async () => {
    const stored = await hashPassword('a long enough password');

    expect(stored).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(stored, 'a long enough password')).toBe(true);
    expect(await verifyPassword(stored, 'a long enough passworD')).toBe(false);
    expect(await verifyPassword('not a hash', 'anything')).toBe(false);
  });

  it('spends the same effort on unknown emails and always refuses', async () => {
    expect(await passwordCheckForUnknownEmail('whatever')).toBe(false);
  });

  it('makes long random tokens and stores only their hash', () => {
    const a = newSecretToken();
    const b = newSecretToken();

    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashToken(a.token));
    expect(a.tokenHash).not.toContain(a.token);
  });
});

describe('accounts, sessions and email links', () => {
  let container: StartedPostgreSqlContainer;
  let database: Database;
  let accountId: string;

  beforeAll(async () => {
    container = await startPostgres();
    await runMigrations(container.getConnectionUri());
    database = createDatabase(container.getConnectionUri());
  });

  afterAll(async () => {
    await database?.close();
    await container?.stop();
  });

  it('creates one account per address, whatever the capitals', async () => {
    const created = await createAccount(database.db, {
      email: ' Asha@Example.com ',
      passwordHash: 'x',
      displayName: 'Asha',
      termsVersion: 'test',
    });
    expect(created).toMatchObject({
      email: 'Asha@Example.com',
      emailKey: 'asha@example.com',
      adultCheck: 'self-declared',
      emailVerifiedAt: null,
    });
    expect(created?.adultDeclaredAt).toBeInstanceOf(Date);
    accountId = created?.id ?? '';

    const again = await createAccount(database.db, {
      email: 'asha@example.com',
      passwordHash: 'y',
      termsVersion: 'test',
    });
    expect(again).toBeNull();
    expect((await findAccountByEmail(database.db, 'ASHA@example.com'))?.id).toBe(accountId);
  });

  it('finds the account for a session until it expires or is deleted', async () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const { token, expiresAt } = await createSession(database.db, accountId, now);

    expect(expiresAt.toISOString()).toBe('2027-01-06T10:00:00.000Z');
    expect((await findSessionAccount(database.db, token, now))?.account.id).toBe(accountId);
    expect(await findSessionAccount(database.db, 'wrong-token', now)).toBeNull();
    expect(
      await findSessionAccount(database.db, token, new Date('2027-01-07T00:00:00Z')),
    ).toBeNull();

    await deleteAllSessions(database.db, accountId);
    expect(await findSessionAccount(database.db, token, now)).toBeNull();
  });

  it('slides an active session forward, at most once an hour', async () => {
    const start = new Date('2026-12-07T10:00:00Z');
    const { token } = await createSession(database.db, accountId, start);
    const found = await findSessionAccount(database.db, token, start);
    if (!found) throw new Error('session should exist');

    const twoHoursLater = new Date('2026-12-07T12:00:00Z');
    await touchSession(database.db, found.sessionId, found.lastSeenAt, twoHoursLater);
    // Still valid a day after the original 30 days ran out.
    expect(
      await findSessionAccount(database.db, token, new Date('2027-01-06T11:00:00Z')),
    ).not.toBeNull();
  });

  it('removes expired sessions', async () => {
    await createSession(database.db, accountId, new Date('2020-01-01T00:00:00Z'));
    expect(await deleteExpiredSessions(database.db, new Date('2026-12-07T00:00:00Z'))).toBe(1);
  });

  it('accepts an email link once, only for its purpose, only before it expires', async () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const token = await createEmailToken(database.db, accountId, 'verify-email', now);

    expect(await consumeEmailToken(database.db, token, 'reset-password', now)).toBeNull();
    expect(await consumeEmailToken(database.db, token, 'verify-email', now)).toBe(accountId);
    expect(await consumeEmailToken(database.db, token, 'verify-email', now)).toBeNull();

    const reset = await createEmailToken(database.db, accountId, 'reset-password', now);
    const in31Minutes = new Date('2026-12-07T10:31:00Z');
    expect(await consumeEmailToken(database.db, reset, 'reset-password', in31Minutes)).toBeNull();
  });

  it('cancels an older link when a new one is sent', async () => {
    const older = await createEmailToken(database.db, accountId, 'reset-password');
    const newer = await createEmailToken(database.db, accountId, 'reset-password');

    expect(await consumeEmailToken(database.db, older, 'reset-password')).toBeNull();
    expect(await consumeEmailToken(database.db, newer, 'reset-password')).toBe(accountId);
  });
});
