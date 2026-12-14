import { z } from 'zod';

/**
 * Online experiments (stage R7), without tracking anyone.
 *
 * Each time a page is drawn, a shelf in an experiment is shown in one variant chosen at random
 * for that page alone. We count, per day, experiment and variant, only two totals: how often the
 * shelf was shown and how often a book on it was clicked. No visit id, cookie, account or child
 * is attached, nothing is kept per person, and nothing is counted under Global Privacy Control.
 * DPDP Act section 9(3): no behavioural monitoring of children.
 */
export const EXPERIMENTS = {
  'popular-ranker': {
    title: 'Popular shelf: R2 order or R5 ranking',
    question:
      'Do families open more books from "Popular for age N" when it is ranked by the R5 model ' +
      'instead of R2 popularity?',
    shelf: 'popular',
    variants: ['r2', 'r5'],
    control: 'r2',
    started: '2026-12-11',
  },
  'local-boost': {
    title: 'Shelves: nearby books lifted or not',
    question:
      'When a family has told us where they are, do they open more books from a shelf when ' +
      'books on a shelf within 5 km are lifted up to 3 places?',
    // Every list shelf except "Popular", which has its own experiment. One variant per page.
    shelf: 'picked, interest and language shelves',
    variants: ['off', 'on'],
    control: 'off',
    started: '2026-12-14',
  },
} as const;

export type ExperimentName = keyof typeof EXPERIMENTS;
export const EXPERIMENT_NAMES = Object.keys(EXPERIMENTS) as ExperimentName[];

export const shelfExperimentSchema = z.object({
  name: z.enum(EXPERIMENT_NAMES as [ExperimentName, ...ExperimentName[]]),
  variant: z.string().min(1).max(20),
});
export type ShelfExperiment = z.infer<typeof shelfExperimentSchema>;

/** A click on a book from a shelf in an experiment: only the experiment and the variant. */
export const shelfClickSchema = shelfExperimentSchema.refine(
  (click) => (EXPERIMENTS[click.name].variants as readonly string[]).includes(click.variant),
  { message: 'is not a variant of this experiment', path: ['variant'] },
);

/** Today's totals wait in Redis hashes like this one until the worker saves them. */
export const experimentCountsKey = (day: string) => `exp:counts:${day}`;
export const FLUSH_EXPERIMENTS_JOB = 'flush-experiments';

export const variantResultSchema = z.object({
  variant: z.string(),
  impressions: z.number().int(),
  clicks: z.number().int(),
  /** clicks / impressions, with a 95% Wilson interval. */
  rate: z.number(),
  low: z.number(),
  high: z.number(),
});

export const experimentResultSchema = z.object({
  name: z.string(),
  title: z.string(),
  question: z.string(),
  started: z.string(),
  control: z.string(),
  variants: z.array(variantResultSchema),
  /** Two-sided p-value of the difference between the first two variants (z-test). */
  pValue: z.number().nullable(),
  /** p-value of the 50/50 split (chi-square): below 0.001 means the counting is broken. */
  splitPValue: z.number().nullable(),
  /** Impressions each variant needs to detect a 20% relative change (power 0.8, alpha 0.05). */
  neededPerVariant: z.number().int().nullable(),
});
export type ExperimentResult = z.infer<typeof experimentResultSchema>;

export const experimentResultsResponseSchema = z.object({
  experiments: z.array(experimentResultSchema),
});
