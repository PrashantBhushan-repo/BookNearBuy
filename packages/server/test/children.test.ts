import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { MAX_CHILDREN, type ChildInput } from '@booknearbuy/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount, createSession } from '../src/auth/accounts.js';
import {
  createChild,
  deleteAccount,
  deleteChild,
  exportAccount,
  findChild,
  listChildren,
  TooManyChildren,
  updateChild,
} from '../src/auth/children.js';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { startPostgres } from '../src/testing/index.js';

const asha: ChildInput = {
  nickname: 'Asha',
  birthYear: 2018,
  schoolClass: null,
  schoolBoard: 'cbse',
  readingLevel: 'growing',
  languages: ['en', 'hi'],
  interests: ['animals', 'funny'],
};

describe('child profiles', () => {
  let container: StartedPostgreSqlContainer;
  let database: Database;
  let parentId: string;
  let otherParentId: string;
  let ashaId: string;

  beforeAll(async () => {
    container = await startPostgres();
    await runMigrations(container.getConnectionUri());
    database = createDatabase(container.getConnectionUri());
    const make = async (email: string) =>
      (await createAccount(database.db, { email, passwordHash: 'x', termsVersion: 't' }))?.id ?? '';
    parentId = await make('parent@example.com');
    otherParentId = await make('other@example.com');
  });

  afterAll(async () => {
    await database?.close();
    await container?.stop();
  });

  it('saves a child together with the parent’s consent', async () => {
    const child = await createChild(database.db, parentId, asha);
    ashaId = child.id;

    expect(child).toMatchObject({
      nickname: 'Asha',
      languages: ['en', 'hi'],
      interests: ['animals', 'funny'],
    });
    const exported = await exportAccount(database.db, parentId);
    expect(exported?.consents).toEqual([
      expect.objectContaining({
        purpose: 'child-profile',
        childNickname: 'Asha',
        withdrawnAt: null,
      }),
    ]);
  });

  it('shows a child only to their own parent', async () => {
    expect(await findChild(database.db, parentId, ashaId)).not.toBeNull();
    expect(await findChild(database.db, otherParentId, ashaId)).toBeNull();
    expect(await listChildren(database.db, otherParentId)).toEqual([]);
    expect(
      await updateChild(database.db, otherParentId, ashaId, { ...asha, nickname: 'Hacked' }),
    ).toBeNull();
    expect(await deleteChild(database.db, otherParentId, ashaId)).toBe(false);
  });

  it('updates a profile', async () => {
    const updated = await updateChild(database.db, parentId, ashaId, {
      ...asha,
      schoolClass: 3,
      interests: [],
    });
    expect(updated).toMatchObject({ schoolClass: 3, interests: [] });
  });

  it('allows at most eight children per account', async () => {
    for (let i = 1; i < MAX_CHILDREN; i++) {
      await createChild(database.db, parentId, { ...asha, nickname: `Child ${i}` });
    }
    await expect(
      createChild(database.db, parentId, { ...asha, nickname: 'One too many' }),
    ).rejects.toBeInstanceOf(TooManyChildren);
  });

  it('removes the profile and its consent when the parent deletes the child', async () => {
    expect(await deleteChild(database.db, parentId, ashaId)).toBe(true);
    const exported = await exportAccount(database.db, parentId);
    expect(exported?.children.map((c) => c.nickname)).not.toContain('Asha');
    expect(exported?.consents.map((c) => c.childNickname)).not.toContain('Asha');
  });

  it('exports what we keep, and deletes all of it with the account', async () => {
    await createSession(database.db, parentId);
    const exported = await exportAccount(database.db, parentId);
    expect(exported).toMatchObject({ account: { email: 'parent@example.com' }, activeSessions: 1 });
    expect(exported?.children).toHaveLength(MAX_CHILDREN - 1);

    await deleteAccount(database.db, parentId);
    expect(await exportAccount(database.db, parentId)).toBeNull();
    const left = await database.pool.query(
      `select (select count(*) from child_profiles where account_id = $1)::int as children,
              (select count(*) from consents where account_id = $1)::int as consents,
              (select count(*) from sessions where account_id = $1)::int as sessions`,
      [parentId],
    );
    expect(left.rows[0]).toEqual({ children: 0, consents: 0, sessions: 0 });
  });
});
