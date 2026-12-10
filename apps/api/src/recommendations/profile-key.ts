import { createHash } from 'node:crypto';
import type { Child } from '@booknearbuy/shared';

/** The single age the shelves use: the middle of the child's reading age, rounded half up. */
export function shelfAgeOf(child: Pick<Child, 'age'>): number {
  return Math.round((child.age.from + child.age.to) / 2);
}

/**
 * Where the ML service stores the "Picked for <name>" list for a declared profile (R5). The same
 * key is computed in Python (services/ml/app/feeds/profiles.py), from the profile only: never a
 * child id, so Redis cannot link a list to a child. Children with the same profile share it.
 */
export function profileKey(child: Pick<Child, 'age' | 'languages' | 'interests'>): string {
  const canonical = [
    String(shelfAgeOf(child)),
    [...child.languages].sort().join(','),
    [...child.interests].sort().join(','),
  ].join('|');
  return `profile:${createHash('sha256').update(canonical).digest('hex').slice(0, 16)}`;
}
