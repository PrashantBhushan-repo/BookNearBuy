import { cn } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import { CONTAINER } from '../../lib/layout';
import { fetchServiceStatus, type Status } from '../../lib/service-status';

export const metadata: Metadata = { title: 'System status' };

// Check the services on every request instead of once at build time.
export const dynamic = 'force-dynamic';

const STATUS_TEXT: Record<Status, string> = { ok: 'ok', down: 'down', unknown: 'unknown' };
const STATUS_CLASS: Record<Status, string> = {
  ok: 'text-accent-ink',
  down: 'text-sale-ink',
  unknown: 'text-ink-soft',
};

export default async function StatusPage() {
  const status = await fetchServiceStatus(process.env.API_URL ?? 'http://127.0.0.1:3001');
  const services = [
    { name: 'API', status: status.api },
    { name: 'DB', status: status.database },
    { name: 'Redis', status: status.redis },
  ];

  return (
    <div className={cn(CONTAINER, 'max-w-xl py-12')}>
      <p className="label-caps text-ink-soft">For developers</p>
      <h1 className="mt-1 font-display text-xl">System status</h1>
      <p className="mt-2 text-ink-soft">
        {services.map((service) => `${service.name} ${STATUS_TEXT[service.status]}`).join(', ')}
      </p>
      <dl className="mt-6 border-t border-rule">
        {services.map((service) => (
          <div key={service.name} className="flex justify-between border-b border-rule py-2.5">
            <dt>{service.name}</dt>
            <dd className={cn('font-mono', STATUS_CLASS[service.status])}>
              {STATUS_TEXT[service.status]}
            </dd>
          </div>
        ))}
      </dl>
      {status.api === 'down' && (
        <p className="mt-4 text-sm text-ink-soft">
          The API did not answer. Start it with <code className="font-mono">pnpm dev</code> and
          reload.
        </p>
      )}
    </div>
  );
}
