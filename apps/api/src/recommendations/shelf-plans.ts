import {
  booksNearby,
  listBooks,
  summariesByIds,
  trendingBooks,
  type Database,
} from '@booknearbuy/server';
import {
  INTEREST_NAMES,
  languageName,
  NEARBY_RADIUS_KM,
  type BookSummary,
  type Child,
  type ShelfExperiment,
} from '@booknearbuy/shared';
import type { Assign } from '../experiments/experiments.service.js';
import type { NearbyRequest, ShelfPlan } from './feed.service.js';
import { profileKey, shelfAgeOf } from './profile-key.js';

type Db = Database['db'];

const MAX_INTEREST_SHELVES = 4;
/** Interests shown to visitors who have not told us any: varied, and well stocked at every age. */
const BROWSE_INTERESTS = ['adventure', 'funny', 'animals', 'mystery'] as const;

/** School class for an age: class 1 is about age 6 (as in readingAgeOf), within classes 1 to 9. */
export function classForAge(age: number): number {
  return Math.min(9, Math.max(1, age - 5));
}

/** No experiment: every shelf shows its usual list. */
const NO_EXPERIMENT: Assign = () => undefined;

/**
 * The popular shelf's list. In the "popular-ranker" experiment (R7) a page shows either R2's
 * popularity order (control) or the R5 ranking for the age; titles and copy stay the same, so
 * families cannot tell which they got.
 */
function popularList(
  age: number,
  size: number,
  assign: Assign,
): Pick<ShelfPlan, 'list' | 'experiment'> {
  const experiment = assign('popular-ranker');
  const key = experiment?.variant === 'r5' ? `popular-r5:${age}` : `popular:${age}`;
  return { list: { key, size }, ...(experiment ? { experiment } : {}) };
}

/** A child's shelves, from the profile the parent declared (R2 to R5). */
export function childPlans(db: Db, child: Child, assign: Assign = NO_EXPERIMENT): ShelfPlan[] {
  const age = shelfAgeOf(child);
  const languages = new Set([...child.languages, 'und']);
  const plans: ShelfPlan[] = [
    {
      key: 'picked',
      title: `Picked for ${child.nickname}`,
      why: `For this age, in the languages you chose first, ranked by how often books are read and what readers of similar books enjoyed. The interests you ticked have their own shelves below. Nothing ${child.nickname} opens changes it.`,
      list: { key: profileKey(child), size: 40 },
    },
    {
      key: 'popular',
      title: `Popular for age ${age}`,
      why: 'The most-read books for this age, in the languages you chose.',
      ...popularList(age, 60, assign),
      fallback: () => listBooks(db, { age, limit: 40 }),
      keep: (book) => languages.has(book.language),
    },
    ...child.interests.slice(0, MAX_INTEREST_SHELVES).map((interest) => ({
      key: `interest:${interest}`,
      title: INTEREST_NAMES[interest],
      why: `Because you said ${child.nickname} enjoys these.`,
      list: { key: `interest:${interest}:${age}`, size: 30 },
    })),
    ...child.languages
      .filter((language) => language !== 'en')
      .map((language) => ({
        key: `lang:${language}`,
        title: `In ${languageName(language)}`,
        why: `Books for this age with an edition in ${languageName(language)}.`,
        list: { key: `lang:${language}:${age}`, size: 30 },
      })),
  ];
  if (child.schoolClass) {
    const schoolClass = child.schoolClass;
    plans.push({
      key: 'class',
      title: `Class ${schoolClass} textbooks`,
      why: 'This year’s NCERT books, in the first language you chose.',
      load: () => listBooks(db, { schoolClass, language: child.languages[0], limit: 12 }),
    });
  }
  return plans;
}

/** Shelves for an age, for anyone: nothing about the visitor is used or kept. */
export function agePlans(db: Db, age: number, assign: Assign = NO_EXPERIMENT): ShelfPlan[] {
  const schoolClass = classForAge(age);
  return [
    {
      key: 'popular',
      title: `Popular for age ${age}`,
      why: `The books readers of ${age} log most often, in every language we have.`,
      ...popularList(age, 40, assign),
      fallback: () => listBooks(db, { age, limit: 40 }),
    },
    {
      key: 'trending',
      title: 'Most opened this week',
      why: 'Counted anonymously across every family on BookNearBuy. We do not track who opened what.',
      load: () => trendingBooks(db, { age, days: 7, limit: 12 }),
    },
    ...BROWSE_INTERESTS.map((interest) => ({
      key: `interest:${interest}`,
      title: INTEREST_NAMES[interest],
      why: `Books for age ${age} that families pick for this.`,
      list: { key: `interest:${interest}:${age}`, size: 30 },
    })),
    {
      key: 'lang:hi',
      title: 'In Hindi',
      why: `हिंदी में किताबें: books for age ${age} with a Hindi edition.`,
      list: { key: `lang:hi:${age}`, size: 30 },
    },
    {
      key: 'class',
      title: `Class ${schoolClass} textbooks`,
      why: `NCERT books for Class ${schoolClass}, the usual class at age ${age}, in English.`,
      load: () => listBooks(db, { schoolClass, language: 'en', limit: 12 }),
    },
  ];
}

/** "Borrow free nearby" needs this many books: a real selection, not a repeat of one copy. */
const BORROW_MIN_BOOKS = 4;

async function nearbyShelfBooks(
  db: Db,
  near: NearbyRequest,
  age: number,
  borrowOnly: boolean,
): Promise<BookSummary[]> {
  const stock = await booksNearby(db, near, {
    age,
    borrowOnly,
    limit: 24,
    radiusKm: NEARBY_RADIUS_KM,
    now: new Date(),
  });
  return summariesByIds(
    db,
    stock.map((s) => s.workId),
  );
}

/**
 * R8: two shelves of what shops and libraries near the family have for this age right now,
 * fresh stock only. Shown only when the page carries a point and has enough books.
 */
export function nearbyPlans(
  db: Db,
  near: NearbyRequest,
  age: number,
  keep?: (book: BookSummary) => boolean,
): ShelfPlan[] {
  const km = NEARBY_RADIUS_KM;
  return [
    {
      key: 'near:any',
      title: 'On a shelf near you',
      why: `Books for age ${age} that a bookshop, stall or library within ${km} km says it has today. Each one shows where and for how much.`,
      load: () => nearbyShelfBooks(db, near, age, false),
      // Even one real copy nearby is worth showing; hiding it would make "nothing near you" untrue.
      minBooks: 1,
      independent: true,
      ...(keep ? { keep } : {}),
    },
    {
      key: 'near:borrow',
      title: 'Borrow free nearby',
      why: `Library copies within ${km} km, confirmed recently. Some libraries ask for a membership.`,
      load: () => nearbyShelfBooks(db, near, age, true),
      minBooks: BORROW_MIN_BOOKS,
      independent: true,
      ...(keep ? { keep } : {}),
    },
  ];
}

/**
 * R8 with a point: puts the nearby shelves second (after "Picked for" or "Popular"), and runs the
 * "local-boost" experiment on the list shelves that have no experiment of their own. One variant
 * for the whole page; without an assignment (Global Privacy Control) nothing is lifted.
 */
export function withNearby(
  plans: ShelfPlan[],
  nearby: ShelfPlan[],
  local: ShelfExperiment | undefined,
): ShelfPlan[] {
  const lifted = plans.map((plan) =>
    plan.list && !plan.experiment && local
      ? { ...plan, experiment: local, boostNearby: local.variant === 'on' }
      : plan,
  );
  return [...lifted.slice(0, 1), ...nearby, ...lifted.slice(1)];
}
