import { z } from 'zod';
import { claimSchema } from './offers.js';
import { accountSchema } from './auth.js';
import { READER_AGE_MAX, READER_AGE_MIN } from './catalog.js';

/** Bump when the consent wording on the child form changes. */
export const CHILD_PROFILE_CONSENT_VERSION = '2026-12-07';
export const MAX_CHILDREN = 8;

export const SCHOOL_BOARDS = ['cbse', 'icse', 'state', 'ib', 'igcse', 'other'] as const;
export const BOARD_NAMES: Record<(typeof SCHOOL_BOARDS)[number], string> = {
  cbse: 'CBSE',
  icse: 'ICSE',
  state: 'State board',
  ib: 'IB',
  igcse: 'Cambridge (IGCSE)',
  other: 'Other',
};

export const READING_LEVELS = ['starting', 'growing', 'confident', 'advanced'] as const;
export const READING_LEVEL_NAMES: Record<(typeof READING_LEVELS)[number], string> = {
  starting: 'Just starting to read alone',
  growing: 'Reads short chapter books',
  confident: 'Reads long books happily',
  advanced: 'Reads anything put in front of them',
};

/** What a child enjoys, in words a parent would use. Fixed, so profiles hold no free text. */
export const INTERESTS = [
  'adventure',
  'funny',
  'mystery',
  'fantasy',
  'animals',
  'science',
  'space',
  'history',
  'mythology',
  'sports',
  'poems',
  'comics',
  'olympiads',
] as const;
export const INTEREST_NAMES: Record<(typeof INTERESTS)[number], string> = {
  adventure: 'Adventure',
  funny: 'Funny stories',
  mystery: 'Mysteries',
  fantasy: 'Magic and fantasy',
  animals: 'Animals and nature',
  science: 'Science and how things work',
  space: 'Space',
  history: 'History and true stories',
  mythology: 'Myths, legends and folk tales',
  sports: 'Sport',
  poems: 'Poems and rhymes',
  comics: 'Comics',
  olympiads: 'Olympiads and school exams',
};

/** Years that give an age from 6 to 14 this year. */
export function birthYearRange(now = new Date()): { min: number; max: number } {
  const year = now.getFullYear();
  return { min: year - READER_AGE_MAX, max: year - READER_AGE_MIN };
}

const currentYear = () => new Date().getFullYear();

export const childInputSchema = z
  .object({
    nickname: z.string().trim().min(1, 'is required').max(30, 'is too long'),
    birthYear: z
      .number()
      .int()
      .refine(
        (y) => y >= currentYear() - READER_AGE_MAX && y <= currentYear() - READER_AGE_MIN,
        `must make the child ${READER_AGE_MIN} to ${READER_AGE_MAX} this year`,
      )
      .nullable()
      .default(null),
    schoolClass: z.number().int().min(1).max(9).nullable().default(null),
    schoolBoard: z.enum(SCHOOL_BOARDS).nullable().default(null),
    readingLevel: z.enum(READING_LEVELS).nullable().default(null),
    languages: z
      .array(z.string().regex(/^[a-z]{2,3}$/))
      .min(1, 'choose at least one')
      .max(6),
    interests: z.array(z.enum(INTERESTS)).max(INTERESTS.length).default([]),
  })
  .refine((child) => child.birthYear !== null || child.schoolClass !== null, {
    message: 'Give a year of birth or a school class',
    path: ['birthYear'],
  });
export type ChildInput = z.infer<typeof childInputSchema>;

/** Creating a profile needs the parent's consent, given on the same form. */
export const createChildRequestSchema = z.object({
  child: childInputSchema,
  consent: z.literal(true, 'Please agree so we can keep this profile'),
});

export const childSchema = z.object({
  id: z.uuid(),
  nickname: z.string(),
  birthYear: z.number().int().nullable(),
  schoolClass: z.number().int().nullable(),
  schoolBoard: z.enum(SCHOOL_BOARDS).nullable(),
  readingLevel: z.enum(READING_LEVELS).nullable(),
  languages: z.array(z.string()),
  interests: z.array(z.enum(INTERESTS)),
  /** The reading age used for shelves this year. */
  age: z.object({ from: z.number().int(), to: z.number().int() }),
  createdAt: z.iso.datetime(),
});
export type Child = z.infer<typeof childSchema>;

export const childListResponseSchema = z.object({ children: z.array(childSchema) });

/**
 * The age to choose books for. A year of birth gives this year's age (one year either way,
 * since we do not keep the birthday). A class gives about class + 5 to class + 6. If both are
 * known, the class narrows it.
 */
export function readingAgeOf(
  child: { birthYear: number | null; schoolClass: number | null },
  now = new Date(),
): { from: number; to: number } {
  const clamp = (n: number) => Math.min(READER_AGE_MAX, Math.max(READER_AGE_MIN, n));
  if (child.birthYear !== null) {
    const age = now.getFullYear() - child.birthYear;
    return { from: clamp(age - 1), to: clamp(age) };
  }
  const schoolClass = child.schoolClass ?? 1;
  return { from: clamp(schoolClass + 5), to: clamp(schoolClass + 6) };
}

export const deleteAccountRequestSchema = z.object({
  password: z.string().min(1, 'is required').max(128),
});

/** Everything we keep about a parent and their children: DPDP Act section 11. */
export const accountExportSchema = z.object({
  exportedAt: z.iso.datetime(),
  account: accountSchema.extend({
    adultDeclaredAt: z.iso.datetime(),
    termsVersion: z.string(),
    lastLoginAt: z.iso.datetime().nullable(),
  }),
  children: z.array(childSchema),
  consents: z.array(
    z.object({
      purpose: z.string(),
      childNickname: z.string().nullable(),
      version: z.string(),
      givenAt: z.iso.datetime(),
      withdrawnAt: z.iso.datetime().nullable(),
    }),
  ),
  activeSessions: z.number().int(),
  /** Places this account manages in the shop and library portal, and its requests to (N2). */
  managedPlaces: z.array(z.object({ name: z.string(), role: z.string() })).default([]),
  placeClaims: z.array(claimSchema).default([]),
});
export type AccountExport = z.infer<typeof accountExportSchema>;
