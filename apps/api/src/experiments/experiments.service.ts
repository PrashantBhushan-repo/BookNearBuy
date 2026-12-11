import {
  countExperiment,
  readExperimentDay,
  recentDays,
  savedExperimentDays,
  type Database,
  type ExperimentDay,
} from '@booknearbuy/server';
import {
  EXPERIMENT_NAMES,
  EXPERIMENTS,
  type ExperimentName,
  type ExperimentResult,
  type Shelf,
  type ShelfExperiment,
} from '@booknearbuy/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';
import { withTimeout } from '../recommendations/feed.service.js';
import { neededPerVariant, splitP, twoProportionP, wilson } from './stats.js';

/** Picks a variant: equal chances, decided afresh for every page. */
export type Assign = (name: ExperimentName) => ShelfExperiment | undefined;

/**
 * Online experiments without tracking (R7). A variant is chosen at random each time a page is
 * drawn and never remembered, so nobody "belongs" to a variant; we only count, per day, how often
 * each variant's shelf was shown and clicked. Under Global Privacy Control nothing is assigned
 * or counted: the page gets the control and no experiment tag.
 */
@Injectable()
export class ExperimentsService {
  private readonly logger = new Logger(ExperimentsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** The assignment for one page: random, or nothing at all under Global Privacy Control. */
  assigner(privacySignal: boolean, random: () => number = Math.random): Assign {
    return (name) => {
      if (privacySignal) return undefined;
      const variants = EXPERIMENTS[name].variants;
      const variant = variants[Math.floor(random() * variants.length)] ?? EXPERIMENTS[name].control;
      return { name, variant };
    };
  }

  /** Counts one impression for every shelf on the page that is in an experiment. */
  async countShown(shelves: Shelf[]): Promise<void> {
    const entries = shelves.flatMap((shelf) =>
      shelf.experiment
        ? [
            {
              experiment: shelf.experiment.name,
              variant: shelf.experiment.variant,
              what: 'impressions' as const,
            },
          ]
        : [],
    );
    await this.count(entries);
  }

  async countClick(click: ShelfExperiment): Promise<void> {
    await this.count([{ experiment: click.name, variant: click.variant, what: 'clicks' }]);
  }

  /** Every experiment's totals so far, with the tests that say how far to trust them. */
  async results(now = new Date()): Promise<ExperimentResult[]> {
    const days = await this.allDays(now);
    return EXPERIMENT_NAMES.map((name) => summarise(name, days));
  }

  private async count(entries: Parameters<typeof countExperiment>[1]): Promise<void> {
    try {
      await withTimeout(countExperiment(this.redis, entries));
    } catch (error) {
      this.logger.warn(`Experiment counts not recorded: ${(error as Error).message}`);
    }
  }

  /**
   * Saved days from PostgreSQL, with the last three days taken from Redis instead when it has
   * them: Redis holds each day's running total, which the worker copies every few minutes.
   */
  private async allDays(now: Date): Promise<ExperimentDay[]> {
    const saved = await savedExperimentDays(this.database.db);
    let live: ExperimentDay[] = [];
    try {
      live = (
        await withTimeout(
          Promise.all(recentDays(now).map((day) => readExperimentDay(this.redis, day))),
        )
      ).flat();
    } catch (error) {
      this.logger.warn(`Live experiment counts unavailable: ${(error as Error).message}`);
    }
    const liveDays = new Set(live.map((row) => `${row.day}|${row.experiment}`));
    return [...saved.filter((row) => !liveDays.has(`${row.day}|${row.experiment}`)), ...live];
  }
}

export function summarise(name: ExperimentName, days: ExperimentDay[]): ExperimentResult {
  const experiment = EXPERIMENTS[name];
  const totals = experiment.variants.map((variant) => {
    const rows = days.filter((d) => d.experiment === name && d.variant === variant);
    const impressions = rows.reduce((sum, d) => sum + d.impressions, 0);
    const clicks = rows.reduce((sum, d) => sum + d.clicks, 0);
    const rate = impressions > 0 ? clicks / impressions : 0;
    return { variant, impressions, clicks, rate, ...wilson(clicks, impressions) };
  });
  const [first, second] = totals;
  const control = totals.find((t) => t.variant === experiment.control);
  return {
    name,
    title: experiment.title,
    question: experiment.question,
    started: experiment.started,
    control: experiment.control,
    variants: totals,
    pValue:
      first && second
        ? twoProportionP(
            { successes: first.clicks, trials: first.impressions },
            { successes: second.clicks, trials: second.impressions },
          )
        : null,
    splitPValue: splitP(totals.map((t) => t.impressions)),
    neededPerVariant: control ? neededPerVariant(control.rate) : null,
  };
}
