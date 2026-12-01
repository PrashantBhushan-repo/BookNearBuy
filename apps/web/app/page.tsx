import { fetchServiceStatus, type Status } from '../lib/service-status';

// Check the services on every request instead of once at build time.
export const dynamic = 'force-dynamic';

const STATUS_TEXT: Record<Status, string> = { ok: 'ok', down: 'down', unknown: 'unknown' };

export default async function StatusPage() {
  const status = await fetchServiceStatus(process.env.API_URL ?? 'http://127.0.0.1:3001');
  const services = [
    { name: 'API', status: status.api },
    { name: 'DB', status: status.database },
    { name: 'Redis', status: status.redis },
  ];

  return (
    <main className="max-w-md p-8">
      <h1 className="text-2xl font-semibold">BookNearBuy</h1>
      <p className="mt-2">
        {services.map((service) => `${service.name} ${STATUS_TEXT[service.status]}`).join(', ')}
      </p>
      <dl className="mt-6 divide-y border-y">
        {services.map((service) => (
          <div key={service.name} className="flex justify-between py-2">
            <dt>{service.name}</dt>
            <dd className="font-mono">{STATUS_TEXT[service.status]}</dd>
          </div>
        ))}
      </dl>
      {status.api === 'down' && (
        <p className="mt-4">
          The API did not answer. Start it with <code className="font-mono">pnpm dev</code> and
          reload.
        </p>
      )}
    </main>
  );
}
