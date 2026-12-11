import type { ExperimentResult } from '@booknearbuy/shared';
import { cn } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CONTAINER } from '../../../lib/layout';
import { getExperimentResults, getSignedInAccount } from '../../../lib/session';

export const metadata: Metadata = { title: 'Shelf experiments' };

const VARIANT_NAMES: Record<string, string> = {
  r2: 'R2 popularity order (control)',
  r5: 'R5 ranking for the age',
};

const percent = (n: number) => `${(n * 100).toFixed(1)}%`;
const whole = new Intl.NumberFormat('en-IN');

/**
 * What the numbers allow us to say, in order of what matters first: a broken split makes every
 * rate untrustworthy; too few impressions make any gap noise; only then is a p-value worth reading.
 */
function verdict(result: ExperimentResult): { tone: 'warn' | 'plain'; text: string } {
  const [control, treatment] = result.variants;
  if (!control || !treatment) return { tone: 'plain', text: 'Not running.' };
  if (result.splitPValue !== null && result.splitPValue < 0.001) {
    return {
      tone: 'warn',
      text: `The 50/50 split is off (p = ${result.splitPValue.toPrecision(2)}): something is miscounting impressions. Do not read the click rates until it is fixed.`,
    };
  }
  const fewest = Math.min(control.impressions, treatment.impressions);
  if (result.neededPerVariant === null || fewest < result.neededPerVariant) {
    const need = result.neededPerVariant
      ? `${whole.format(result.neededPerVariant)} per version`
      : 'a first click on the control';
    return {
      tone: 'plain',
      text: `Too early to call: ${whole.format(fewest)} impressions so far, and spotting a 20% change needs ${need}. Gaps until then are mostly chance.`,
    };
  }
  if (result.pValue !== null && result.pValue < 0.05) {
    const better = treatment.rate > control.rate ? treatment : control;
    return {
      tone: 'plain',
      text: `${VARIANT_NAMES[better.variant] ?? better.variant} gets more books opened (p = ${result.pValue.toPrecision(2)}).`,
    };
  }
  return {
    tone: 'plain',
    text: `No clear difference (p = ${result.pValue?.toPrecision(2) ?? '–'}). Keeping the control costs nothing.`,
  };
}

export default async function ExperimentsPage() {
  const account = await getSignedInAccount();
  if (!account) redirect('/login?next=/admin/experiments');
  if (!account.isAdmin) {
    return (
      <div className={cn(CONTAINER, 'py-14')}>
        <h1 className="font-display text-2xl tracking-tight">Shelf experiments are for editors</h1>
        <p className="mt-3 max-w-prose text-ink-soft">
          Your account can&rsquo;t open this page. Ask the person who runs BookNearBuy to make your
          account an editor.
        </p>
      </div>
    );
  }
  const results = await getExperimentResults();

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <p className="label-caps text-ink-soft">Admin · shelf experiments</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">
        Which shelf order gets books opened
      </h1>
      <p className="mt-3 max-w-prose text-ink-soft">
        Each page load shows one version at random and forgets it. We count, per day, only how often
        each version was shown and how often a book on it was opened. Today&rsquo;s numbers are
        live; earlier days come from the nightly copy.
      </p>

      {!results ? (
        <p className="mt-8">The API is not answering, so there are no numbers to show.</p>
      ) : (
        results.map((result) => {
          const call = verdict(result);
          return (
            <section key={result.name} aria-labelledby={result.name} className="mt-10">
              <h2 id={result.name} className="font-display text-lg">
                {result.title}
              </h2>
              <p className="mt-1 max-w-prose text-sm text-ink-soft">
                {result.question} Running since {result.started}.
              </p>
              <div
                role="region"
                aria-label={result.title}
                tabIndex={0}
                className="mt-4 overflow-x-auto"
              >
                <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-y border-rule-strong">
                      {['Version', 'Shown', 'Books opened', 'Rate', '95% interval'].map((cell) => (
                        <th
                          key={cell}
                          scope="col"
                          className="label-caps py-2 pr-4 font-semibold text-ink-soft"
                        >
                          {cell}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.variants.map((v) => (
                      <tr key={v.variant} className="border-b border-rule">
                        <td className="py-3 pr-4 font-medium">
                          {VARIANT_NAMES[v.variant] ?? v.variant}
                        </td>
                        <td className="tabular pr-4">{whole.format(v.impressions)}</td>
                        <td className="tabular pr-4">{whole.format(v.clicks)}</td>
                        <td className="tabular pr-4">{v.impressions ? percent(v.rate) : '–'}</td>
                        <td className="tabular pr-4 text-ink-soft">
                          {v.impressions ? `${percent(v.low)} to ${percent(v.high)}` : '–'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p
                className={cn(
                  'mt-4 max-w-prose border-l-2 pl-3 text-sm',
                  call.tone === 'warn' ? 'border-stale-ink text-stale-ink' : 'border-rule-strong',
                )}
              >
                {call.text}
              </p>
            </section>
          );
        })
      )}
    </div>
  );
}
