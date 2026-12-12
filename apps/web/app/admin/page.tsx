import { Badge, Button, cn } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SampleNote } from '../../components/sample-note';
import { CONTAINER } from '../../lib/layout';

export const metadata: Metadata = { title: 'Admin' };

const WAITING = [
  { name: 'Pages & Pens', kind: 'Bookshop', area: 'Civil Lines, Nagpur', sent: '2 h ago' },
  { name: 'Ward 12 Reading Room', kind: 'Library', area: 'Mahal, Nagpur', sent: 'yesterday' },
  {
    name: 'Station Road Book Stall',
    kind: 'Book stall',
    area: 'Sadar, Nagpur',
    sent: '3 days ago',
  },
];

const IMPORTS = [
  {
    shop: 'Ruled Margin Books',
    file: 'stock-december.xlsx',
    rows: '1,200',
    problems: 15,
    status: 'Done',
  },
  {
    shop: 'Corner Shelf Book Stall',
    file: 'used-books.csv',
    rows: '342',
    problems: 0,
    status: 'Done',
  },
  { shop: 'Readwell Rentals', file: 'rentals.csv', rows: '88', problems: 88, status: 'Failed' },
];

function Table({
  caption,
  head,
  children,
}: {
  caption: string;
  head: string[];
  children: ReactNode;
}) {
  return (
    // Focusable so keyboard users can scroll the table sideways on small screens.
    <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto">
      <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-y border-rule-strong">
            {head.map((cell) => (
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
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export default function AdminPage() {
  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <p className="label-caps text-ink-soft">Admin · preview</p>
      <h1 className="mt-1 font-display text-xl tracking-tight">Today at a glance</h1>
      <p className="mt-3 text-sm">
        <a href="/admin/review" className="text-accent-ink underline underline-offset-4">
          Book review
        </a>{' '}
        <span className="text-ink-soft">
          is live: check reading ages and hide books that are not right for children.
        </span>
      </p>
      <p className="mt-1 text-sm">
        <a href="/admin/experiments" className="text-accent-ink underline underline-offset-4">
          Shelf experiments
        </a>{' '}
        <span className="text-ink-soft">
          are live: which ordering of a shelf families open more books from.
        </span>
      </p>
      <p className="mt-1 text-sm">
        <a href="/admin/claims" className="text-accent-ink underline underline-offset-4">
          Place claims
        </a>{' '}
        <span className="text-ink-soft">
          are live: check that people really run the shops and libraries they ask to manage.
        </span>
      </p>
      <p className="mt-1 text-sm">
        <a href="/admin/syncs" className="text-accent-ink underline underline-offset-4">
          Partner feeds
        </a>{' '}
        <span className="text-ink-soft">
          are live: libraries, online sellers and rental services we read on a schedule.
        </span>
      </p>
      <SampleNote className="mt-3">Every row below is invented.</SampleNote>

      <section aria-labelledby="waiting" className="mt-10">
        <h2 id="waiting" className="font-display text-lg">
          Waiting for approval <span className="tabular text-ink-soft">3</span>
        </h2>
        <div className="mt-3">
          <Table
            caption="Providers waiting for approval"
            head={['Provider', 'Type', 'Area', 'Sent', '']}
          >
            {WAITING.map((row) => (
              <tr key={row.name} className="border-b border-rule">
                <td className="py-3 pr-4 font-medium">{row.name}</td>
                <td className="pr-4 text-ink-soft">{row.kind}</td>
                <td className="pr-4 text-ink-soft">{row.area}</td>
                <td className="pr-4 text-ink-soft">{row.sent}</td>
                <td className="py-2 text-right whitespace-nowrap">
                  <Button size="sm" variant="secondary" disabled>
                    Review
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        </div>
      </section>

      <section aria-labelledby="imports" className="mt-12">
        <h2 id="imports" className="font-display text-lg">
          Recent spreadsheet imports
        </h2>
        <div className="mt-3">
          <Table
            caption="Recent spreadsheet imports"
            head={['Shop', 'File', 'Rows', 'Need attention', 'Status']}
          >
            {IMPORTS.map((row) => (
              <tr key={row.file} className="border-b border-rule">
                <td className="py-3 pr-4 font-medium">{row.shop}</td>
                <td className="pr-4 font-mono text-xs text-ink-soft">{row.file}</td>
                <td className="tabular pr-4">{row.rows}</td>
                <td className={cn('tabular pr-4', row.problems > 0 && 'text-stale-ink')}>
                  {row.problems}
                </td>
                <td>
                  {row.status === 'Failed' ? (
                    <Badge kind="stale">Failed</Badge>
                  ) : (
                    <span className="text-ink-soft">{row.status}</span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </div>
      </section>
    </div>
  );
}
