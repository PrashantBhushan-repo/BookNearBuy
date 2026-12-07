import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/**
 * Passwords are hashed with Argon2id, the algorithm OWASP recommends: deliberately slow and
 * memory-hungry, so guessing millions of passwords from a stolen table is impractical.
 * Settings are OWASP's minimum (19 MiB, 2 passes); the result string records them, so they can be
 * raised later without breaking existing hashes.
 */
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false; // a malformed hash never signs anyone in
  }
}

/**
 * A hash computed once, used when an email is unknown so a failed sign-in takes as long as a
 * real one. Otherwise response time would reveal which addresses have accounts.
 */
let dummyHash: Promise<string> | undefined;
export function passwordCheckForUnknownEmail(password: string): Promise<boolean> {
  dummyHash ??= hashPassword('not-a-real-password-for-timing');
  return dummyHash.then((h) => verifyPassword(h, password)).then(() => false);
}

/** 32 random bytes for cookies and email links; only the SHA-256 hash is ever stored. */
export function newSecretToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

/** Random tokens are long enough that a fast hash is safe here (unlike passwords). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** One address, one account, whatever the capitals or spaces. */
export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}
