import { READER_AGE_MAX, READER_AGE_MIN, type AgeSource, type BookKind } from '@booknearbuy/shared';

export interface ReadingAge {
  from: number;
  to: number;
  source: AgeSource;
}

const lower = (subjects: readonly string[]) => subjects.map((s) => s.toLowerCase());

/** Keeps the part of a range that falls within 6 to 14, or null when nothing does. */
function clampToReaders(from: number, to: number, source: AgeSource): ReadingAge | null {
  let clampedFrom = Math.max(from, READER_AGE_MIN);
  const clampedTo = Math.min(to, READER_AGE_MAX);
  if (clampedFrom > clampedTo) return null;
  // A source range that runs past 14 (US "Grade 9-12" tags on Harry Potter give 14 to 17) would
  // clip to "Age 14" alone, which reads as precise when it is not. Such books get the teen band.
  if (source === 'source' && to > READER_AGE_MAX && clampedTo - clampedFrom < 2) {
    clampedFrom = Math.min(clampedFrom, 12);
  }
  return { from: clampedFrom, to: clampedTo, source };
}

/** "Ages 9-12", "Ages 8 and up", "Grade 4", "Reading Level-Grade 3", "Interest age: from c 7 years". */
function ageFromSubject(subject: string): [number, number] | null {
  const range = subject.match(/\bages?\s*(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\b/);
  if (range) return [Number(range[1]), Number(range[2])];

  const andUp = subject.match(/\bages?\s*(\d{1,2})\s*(?:\+|and up|&\s*up)/);
  if (andUp) return [Number(andUp[1]), Number(andUp[1]) + 4];

  const interest = subject.match(/interest age:\s*from c?\s*(\d{1,2})\s*years?/);
  if (interest) return [Number(interest[1]), Number(interest[1]) + 4];

  // School grade N is roughly age N+5 to N+6 (Class 1 is about age 6).
  const grade = subject.match(/\bgrade\s*(\d{1,2})\b/);
  if (grade) return [Number(grade[1]) + 5, Number(grade[1]) + 6];

  return null;
}

const has = (subjects: string[], ...needles: string[]) =>
  subjects.some((s) => needles.some((n) => s.includes(n)));

/**
 * Topics that make a book unsuitable for anyone under 15, whatever age a source states.
 * Open Library tags some of these books "Juvenile fiction" because they are shelved as
 * young adult. Word boundaries matter: "rape" must not match "grapes".
 */
const MATURE_TOPICS =
  /\b(sexual (abuse|assault|violence|behaviou?r)|sex crimes?|sex instruction|rape|self-mutilation|self-harm|cutting \(self|suicid\w*|erotic\w*|drug abuse|substance abuse|incest|prostitut\w*)\b|^sex$/;
// Deliberately not here: "sexual minorities", "sexual orientation", "gender identity". Books
// with LGBTQ characters are not mature by that fact; teen ones still get 12 to 14.

/**
 * Signs a book is written for teenagers: young adult shelving, teenage characters, romance.
 * These books get 12 to 14 at most, never the 8 to 12 that "juvenile" alone would give.
 */
const TEEN_SIGNS =
  /\b(young adult|teen fiction|teenagers?|teenage|nyt:young-adult|love stories|romance|man-woman relationships|dating|first love|(fifteen|sixteen|seventeen|eighteen)-year-old|high schools?|coming of age|bildungsroman)/;

/**
 * Shelving tags for books written for adults. Strong ones ("Smut", "Spicy", "New adult") rule a
 * book out whatever else it is tagged. Weak ones (a bare "Adult", "Adult fiction") are noisy:
 * Open Library puts "ADULT" on The Adventures of Tom Sawyer, probably for one adult edition. They
 * rule a book out only when nothing says it is for young readers.
 */
const STRONG_ADULT =
  /\b(new adult|smut|spicy|steamy|dark romance|erotica|explicit( content)?|bdsm)\b|\b18\+/;
const WEAK_ADULT =
  /^adults?$|^adult (fiction|romance|literature|content|books?)$|\bfor adults\b|\bmature content\b/;

/** A tag saying the book is for young readers. Teen signs only count next to one of these. */
const YOUTH_SIGNS =
  /\b(juvenile|children|child's|young adult|teens?|teen fiction|nyt:young-adult|nyt:childrens|middle grade|picture books?|school stories|bal sahitya)\b|बाल/;

/**
 * Books Open Library shelves for children by mistake, which no tag rule can catch (A Court of
 * Wings and Ruin is tagged "Children's fiction"). An editorial list, kept short and explained:
 * adult romance series and authors who write mainly for adults. Replace with an admin "hide this
 * book" tool and reviewed ages from publishers or librarians.
 */
const ADULT_TITLES =
  /^a court of (thorns and roses|mist and fury|wings and ruin|frost and starlight|silver flames)\b|^fifty shades\b|^haunting adeline\b|^hunting adeline\b/i;
const ADULT_AUTHORS = new Set([
  'colleen hoover',
  'h. d. carlton',
  'h.d. carlton',
  'e. l. james',
  'e.l. james',
  'anna todd',
  'penelope douglas',
  'ana huang',
  'tarryn fisher',
]);

/** True when the subjects name a topic or an audience we never show to children. */
export function hasMatureTopic(subjects: readonly string[]): boolean {
  const tags = lower(subjects);
  if (tags.some((s) => MATURE_TOPICS.test(s) || STRONG_ADULT.test(s))) return true;
  const youth = tags.some((s) => YOUTH_SIGNS.test(s));
  return !youth && tags.some((s) => WEAK_ADULT.test(s));
}

/**
 * The reason a book must never be in a children's catalogue, or null. Checked before any
 * reading age is worked out: mature topics, adult-audience tags, and the editorial list.
 */
export function notForChildren(input: {
  title: string;
  authors: readonly string[];
  subjects: readonly string[];
}): string | null {
  if (hasMatureTopic(input.subjects)) return 'mature topic or adult audience';
  if (ADULT_TITLES.test(input.title.trim())) return 'on the adult titles list';
  if (input.authors.some((a) => ADULT_AUTHORS.has(a.trim().toLowerCase()))) {
    return 'author writes for adults';
  }
  return null;
}

/**
 * Decides the reading age, in this order:
 * 1. a school class (Class N is about age N+5 to N+6);
 * 2. mature topics (self-harm, sexual abuse, suicide...): never for children, so skipped;
 * 3. an age or grade written in the subjects (the source told us);
 * 4. rules from subjects: picture book 6-7, teenage signs 12-14, children's books 8-12.
 * Returns null when the book is not for children aged 6 to 14, so it is skipped.
 */
export function inferReadingAge(input: {
  subjects: readonly string[];
  schoolClass?: number | null;
}): ReadingAge | null {
  if (input.schoolClass) {
    return clampToReaders(input.schoolClass + 5, input.schoolClass + 6, 'class');
  }

  const subjects = lower(input.subjects);
  if (hasMatureTopic(subjects)) return null;

  // Several subjects may give ages; take the widest range they describe together.
  const stated = subjects.map(ageFromSubject).filter((r): r is [number, number] => r !== null);
  if (stated.length > 0) {
    const from = Math.min(...stated.map(([f]) => f));
    const to = Math.max(...stated.map(([, t]) => t));
    return clampToReaders(from, to, 'source');
  }

  if (has(subjects, 'picture book', 'board book', 'stories in rhyme', 'toy and movable')) {
    return { from: 6, to: 7, source: 'rule' };
  }
  // Teen signs (romance, dating, high school) count only on a book shelved for young readers:
  // on their own they describe plenty of adult novels.
  const youth = subjects.some((s) => YOUTH_SIGNS.test(s));
  if (youth && subjects.some((s) => TEEN_SIGNS.test(s))) {
    return { from: 12, to: 14, source: 'rule' };
  }
  if (has(subjects, 'juvenile', "children's", 'children', 'bal sahitya', 'बाल')) {
    return { from: 8, to: 12, source: 'rule' };
  }
  return null;
}

/** Picks one kind from the subjects. A school class always means a textbook. */
export function inferKind(input: {
  subjects: readonly string[];
  schoolClass?: number | null;
}): BookKind {
  if (input.schoolClass) return 'textbook';
  const subjects = lower(input.subjects);
  if (has(subjects, 'comics', 'graphic novel', 'cartoons and comics')) return 'comics';
  if (has(subjects, 'picture book', 'board book', 'toy and movable')) return 'picture-book';
  if (has(subjects, 'poetry', 'stories in rhyme', 'nursery rhymes')) return 'poetry';
  if (has(subjects, 'fiction', 'stories', 'fairy tales', 'folklore', 'fables', 'novel')) {
    return 'fiction';
  }
  if (has(subjects, 'juvenile literature', 'textbooks', 'study and teaching')) return 'non-fiction';
  return 'fiction';
}

/**
 * "J.K. Rowling" and "J. K. Rowling" become the same key. Only Latin accents are dropped
 * ("Éric" = "Eric"); Hindi vowel signs are part of the word and stay.
 */
export function authorKey(name: string): string {
  return name
    .normalize('NFD')
    .toLowerCase()
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
    .normalize('NFC');
}

/** URL slug from a title plus a short stable suffix: "matilda-ol45883w". */
export function makeSlug(title: string, sourceRef: string): string {
  const base = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}]/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-$/, '');
  // Last part of the source id: "/works/OL82563W" gives "ol82563w".
  const suffix = (sourceRef.split('/').filter(Boolean).pop() ?? sourceRef)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(-12);
  // Titles in Devanagari and other scripts have no Latin letters to keep.
  return base ? `${base}-${suffix}` : `book-${suffix}`;
}

/**
 * Cleans the long subject lists Open Library returns: drops shelving codes and duplicates,
 * keeps short, readable ones ("Friendship", "Adventure stories").
 */
export function cleanSubjects(subjects: readonly string[], limit = 12): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of subjects) {
    const subject = raw.replace(/\s+/g, ' ').trim();
    const key = subject.toLowerCase();
    if (!subject || subject.length > 40 || seen.has(key)) continue;
    if (/[/:]|--|\bnyt:|accessible book|protected daisy|in library|large type/i.test(subject)) {
      continue;
    }
    seen.add(key);
    kept.push(subject);
    if (kept.length === limit) break;
  }
  return kept;
}
