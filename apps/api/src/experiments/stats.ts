/**
 * The statistics behind the experiment report (R7), small enough to read in one sitting.
 * Each shelf impression is a trial and a click on one of its books a success, so a variant's
 * click rate is a proportion and two variants are compared as two proportions.
 */

const Z_95 = 1.959964; // two-sided 95%
const Z_POWER_80 = 0.841621;

/**
 * The complementary error function, erfc(x) = 1 - erf(x), to about 1e-7 (Abramowitz and Stegun
 * 7.1.26). Enough for p-values shown to three places.
 */
export function erfc(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const value = poly * Math.exp(-a * a);
  return sign === 1 ? value : 2 - value;
}

/** Two-sided p-value of a standard normal statistic. */
export function twoSidedP(z: number): number {
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
}

/**
 * The Wilson score interval for a proportion: unlike "rate plus or minus 1.96 standard errors"
 * it stays inside 0 to 1 and behaves with few clicks, which is where an experiment starts.
 */
export function wilson(successes: number, trials: number, z = Z_95): { low: number; high: number } {
  if (trials === 0) return { low: 0, high: 0 };
  const p = successes / trials;
  const z2 = z * z;
  const centre = (p + z2 / (2 * trials)) / (1 + z2 / trials);
  const half =
    (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / (1 + z2 / trials);
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/**
 * Pooled two-proportion z-test: if both variants truly had the same click rate, how often would
 * a gap this large appear by chance? Null when either variant has no impressions yet.
 */
export function twoProportionP(
  a: { successes: number; trials: number },
  b: { successes: number; trials: number },
): number | null {
  if (a.trials === 0 || b.trials === 0) return null;
  const pooled = (a.successes + b.successes) / (a.trials + b.trials);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials));
  if (se === 0) return 1;
  return twoSidedP((a.successes / a.trials - b.successes / b.trials) / se);
}

/**
 * Sample ratio mismatch: variants are assigned 50/50, so their impressions should be close to
 * equal. A chi-square test (one degree of freedom) of the split; a tiny p-value means the
 * counting or assignment is broken and the click rates cannot be trusted.
 */
export function splitP(counts: number[]): number | null {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (counts.length !== 2 || total === 0) return null;
  const expected = total / 2;
  const chi = counts.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
  return erfc(Math.sqrt(chi / 2));
}

/**
 * Impressions each variant needs to notice a change of `relative` (0.2 = 20%) in the control's
 * click rate, 80% of the time, at the 5% level. Null until the control has a click rate.
 */
export function neededPerVariant(controlRate: number, relative = 0.2): number | null {
  if (controlRate <= 0 || controlRate >= 1) return null;
  const p1 = controlRate;
  const p2 = Math.min(0.999, p1 * (1 + relative));
  const mean = (p1 + p2) / 2;
  const top =
    Z_95 * Math.sqrt(2 * mean * (1 - mean)) + Z_POWER_80 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((top * top) / ((p2 - p1) * (p2 - p1)));
}
