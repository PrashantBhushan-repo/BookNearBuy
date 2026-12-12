'use client';

import type { Sync, SyncFormat } from '@booknearbuy/shared';
import { Button, Select, TextField, useToast } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../../lib/auth-client';

type Target = 'existing' | 'online-new' | 'online-used' | 'rental';

const TARGETS: { value: Target; label: string }[] = [
  { value: 'existing', label: 'A place already in the directory (e.g. a library)' },
  { value: 'online-new', label: 'A new online seller of new books' },
  { value: 'online-used', label: 'A new online seller of used books' },
  { value: 'rental', label: 'A new rental service' },
];

const FORMATS: { value: SyncFormat; label: string }[] = [
  { value: 'offers-feed', label: 'Offers feed (our format, prices in paise)' },
  { value: 'library-holdings', label: 'Library holdings (copies and loan days)' },
];

const INTERVALS = [
  { value: '60', label: 'Every hour' },
  { value: '360', label: 'Every 6 hours' },
  { value: '1440', label: 'Once a day' },
];

/** Adds a partner feed. The worker reads it within a minute, then on the schedule. */
export function AddSyncForm() {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<Target>('existing');
  const [format, setFormat] = useState<SyncFormat>('library-holdings');
  const [interval, setInterval] = useState('360');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const get = (name: string) => String(data.get(name) ?? '').trim();
    const body =
      target === 'existing'
        ? { placeSlug: get('placeSlug').replace(/^.*\/places\//, '') }
        : { newPlace: { name: get('name'), kind: target, website: get('website') } };
    setBusy(true);
    setError(undefined);
    const result = await callApi('POST', 'admin/syncs', {
      ...body,
      format,
      url: get('url'),
      intervalMinutes: Number(interval),
    });
    setBusy(false);
    setFieldErrors(result.fieldErrors);
    if (!result.ok) {
      setError(result.message || 'The feed was not added.');
      return;
    }
    form.reset();
    toast({ title: 'Feed added', description: 'The worker reads it within a minute.' });
    router.refresh();
  };

  return (
    <form onSubmit={submit} noValidate className="grid max-w-2xl gap-4 sm:grid-cols-2">
      <Select
        label="Whose feed"
        value={target}
        onValueChange={(v) => {
          const next = v as Target;
          setTarget(next);
          setFormat(next === 'existing' ? 'library-holdings' : 'offers-feed');
        }}
        options={TARGETS}
        className="sm:col-span-2"
      />
      {target === 'existing' ? (
        <TextField
          name="placeSlug"
          label="The place's address on BookNearBuy"
          hint="Paste its /places/… link or just the last part"
          error={fieldErrors.placeSlug}
          className="sm:col-span-2"
        />
      ) : (
        <>
          <TextField name="name" label="Name" error={fieldErrors['newPlace.name']} />
          <TextField
            name="website"
            label="Website families go to"
            placeholder="https://"
            error={fieldErrors['newPlace.website']}
          />
        </>
      )}
      <TextField
        name="url"
        label="Feed address"
        placeholder="https://"
        error={fieldErrors.url}
        className="sm:col-span-2"
      />
      <Select
        label="Format"
        value={format}
        onValueChange={(v) => setFormat(v as SyncFormat)}
        options={FORMATS}
      />
      <Select label="How often" value={interval} onValueChange={setInterval} options={INTERVALS} />
      {error && (
        <p role="alert" className="text-sm text-sale-ink sm:col-span-2">
          {error}
        </p>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" loading={busy}>
          Add feed
        </Button>
      </div>
    </form>
  );
}

/** Run now, pause and resume. */
export function SyncActions({ sync }: { sync: Sync }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<'run' | 'toggle'>();

  const act = async (kind: 'run' | 'toggle') => {
    setBusy(kind);
    const result =
      kind === 'run'
        ? await callApi('POST', `admin/syncs/${sync.id}/run`)
        : await callApi('PATCH', `admin/syncs/${sync.id}`, { enabled: !sync.enabled });
    setBusy(undefined);
    if (!result.ok) {
      toast({ title: result.message || 'That did not work. Try again.' });
      return;
    }
    if (kind === 'run') toast({ title: 'Queued', description: 'It runs within a minute.' });
    router.refresh();
  };

  return (
    <div className="flex flex-wrap gap-2">
      {sync.enabled && (
        <Button variant="secondary" loading={busy === 'run'} onClick={() => act('run')}>
          Run now
        </Button>
      )}
      <Button variant="quiet" loading={busy === 'toggle'} onClick={() => act('toggle')}>
        {sync.enabled ? 'Pause' : 'Resume'}
      </Button>
    </div>
  );
}
