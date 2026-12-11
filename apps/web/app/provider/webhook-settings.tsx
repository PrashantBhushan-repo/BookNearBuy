'use client';

import type { WebhookDelivery, WebhookSettings } from '@booknearbuy/shared';
import { Button, formatAge, useToast } from '@booknearbuy/ui';
import { Copy } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { callApi } from '../../lib/auth-client';

/** A value to paste into the shop's own system, with a copy button. */
function CopyField({
  label,
  value,
  secret = false,
}: {
  label: string;
  value: string;
  secret?: boolean;
}) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: `${label} copied` });
    } catch {
      toast({ title: 'Could not copy; select the text and copy it instead.' });
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium text-ink">{label}</p>
      <div className="flex items-stretch gap-2">
        <code
          className="min-w-0 flex-1 rounded-xs border border-rule bg-card px-3 py-2 font-mono text-xs break-all text-ink"
          aria-label={secret ? `${label} (keep it private)` : label}
        >
          {value}
        </code>
        <Button
          variant="secondary"
          size="icon"
          onClick={copy}
          aria-label={`Copy ${label.toLowerCase()}`}
        >
          <Copy aria-hidden />
        </Button>
      </div>
    </div>
  );
}

const SIGNING_EXAMPLE = `timestamp = current Unix time in seconds
signature = hex(HMAC-SHA256(secret, timestamp + "." + body))

POST <address>
Content-Type: application/json
x-bnb-timestamp: <timestamp>
x-bnb-signature: v1=<signature>

{ "eventId": "your-own-id-1",
  "event": "offers.updated",
  "occurredAt": "2026-12-12T10:30:00+05:30",
  "offers": [ { "isbn": "9780141365466", "type": "new",
                "pricePaise": 29900, "copies": 4, "inStock": true } ] }`;

/**
 * Connects a shop's own billing or stock system (N4): it sends us signed messages when prices or
 * stock change, instead of anyone uploading files.
 */
export function WebhookConnect({
  providerId,
  settings,
}: {
  providerId: string;
  settings: WebhookSettings;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<'create' | 'rotate'>();
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [error, setError] = useState<string>();

  const post = async (kind: 'create' | 'rotate') => {
    setBusy(kind);
    setError(undefined);
    const result = await callApi(
      'POST',
      `portal/places/${providerId}/webhook${kind === 'rotate' ? '/rotate' : ''}`,
    );
    setBusy(undefined);
    setConfirmRotate(false);
    if (!result.ok) {
      setError(result.message || 'That did not work. Please try again.');
      return;
    }
    toast({
      title: kind === 'create' ? 'Webhook address created' : 'New secret made',
      description:
        kind === 'rotate' ? 'Messages signed with the old secret are now refused.' : undefined,
    });
    router.refresh();
  };

  const { endpoint } = settings;
  if (!endpoint) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-ink-soft">
          If your billing or stock software can send webhooks, it can tell us about price and stock
          changes the moment they happen. Ask whoever runs your software to set it up with the
          address and secret you get here.
        </p>
        {error && (
          <p role="alert" className="text-sm text-sale-ink">
            {error}
          </p>
        )}
        <Button variant="secondary" loading={busy === 'create'} onClick={() => post('create')}>
          Create a webhook address
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <CopyField label="Webhook address" value={endpoint.url} />
      <details>
        <summary className="cursor-pointer text-sm text-accent-ink underline underline-offset-4">
          Show the signing secret
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <CopyField label="Signing secret" value={endpoint.secret} secret />
          <p className="text-sm text-ink-soft">
            Anyone with this secret can change your prices on BookNearBuy. Give it only to whoever
            sets up your software.
            {endpoint.rotatedAt && ` Made ${formatAge(new Date(endpoint.rotatedAt), new Date())}.`}
          </p>
          {confirmRotate ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-ink">The old secret stops working at once. Go ahead?</p>
              <Button
                variant="destructive"
                loading={busy === 'rotate'}
                onClick={() => post('rotate')}
              >
                Yes, make a new secret
              </Button>
              <Button variant="quiet" onClick={() => setConfirmRotate(false)}>
                Keep this one
              </Button>
            </div>
          ) : (
            <div>
              <Button variant="secondary" onClick={() => setConfirmRotate(true)}>
                Make a new secret
              </Button>
            </div>
          )}
        </div>
      </details>
      <details>
        <summary className="cursor-pointer text-sm text-accent-ink underline underline-offset-4">
          How your software signs a message
        </summary>
        <pre className="mt-2 overflow-x-auto rounded-xs border border-rule bg-card p-3 font-mono text-xs text-ink">
          {SIGNING_EXAMPLE}
        </pre>
        <p className="mt-2 text-sm text-ink-soft">
          Prices are in paise (₹299 is 29900). Sending the same eventId again is safe. A message
          whose occurredAt is older than what we already have for a book changes nothing.
        </p>
      </details>
      {error && (
        <p role="alert" className="text-sm text-sale-ink">
          {error}
        </p>
      )}
      <WebhookDeliveryList deliveries={settings.deliveries} />
    </div>
  );
}

function summary(d: WebhookDelivery): string {
  const n = (count: number) => count.toLocaleString('en-IN');
  const parts = [`${n(d.offersTotal)} ${d.offersTotal === 1 ? 'offer' : 'offers'}`];
  if (d.added) parts.push(`${n(d.added)} added`);
  if (d.updated) parts.push(`${n(d.updated)} updated`);
  if (d.older) parts.push(`${n(d.older)} older than what we had`);
  if (d.waiting) parts.push(`${n(d.waiting)} being looked up`);
  if (d.failed) parts.push(`${n(d.failed)} not added`);
  return parts.join(' · ');
}

const STATUS_TEXT: Record<WebhookDelivery['status'], string> = {
  queued: 'Received, waiting to be saved',
  running: 'Being saved now',
  done: '',
  failed: 'Could not be saved. We keep it in our failed list to look at.',
};

/** The latest messages; refreshes every few seconds while one is unfinished. */
function WebhookDeliveryList({ deliveries }: { deliveries: WebhookDelivery[] }) {
  const router = useRouter();
  const pending = deliveries.some((d) => d.status === 'queued' || d.status === 'running');
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => router.refresh(), 3_000);
    return () => clearTimeout(timer);
  }, [pending, deliveries, router]);

  if (!deliveries.length) {
    return <p className="text-sm text-ink-soft">No messages yet.</p>;
  }
  const now = new Date();
  return (
    <div>
      <h3 className="label-caps text-ink-soft">Latest messages</h3>
      <ul className="mt-1 border-t border-rule" aria-live="polite">
        {deliveries.map((d) => (
          <li key={d.id} className="border-b border-rule py-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="min-w-0 font-mono text-xs break-all text-ink">{d.eventId}</p>
              <p className="text-ink-soft">received {formatAge(new Date(d.receivedAt), now)}</p>
            </div>
            <p className={d.status === 'failed' ? 'text-sale-ink' : 'text-ink-soft'}>
              {d.status === 'done' ? summary(d) : STATUS_TEXT[d.status]}
            </p>
            {d.problems.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-ink-soft">
                {d.problems.slice(0, 5).map((p) => (
                  <li key={`${p.index}-${p.message}`}>
                    Offer {p.index + 1}
                    {p.isbn ? ` (${p.isbn})` : ''}: {p.message}
                  </li>
                ))}
                {d.problems.length > 5 && <li>and {d.problems.length - 5} more</li>}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
