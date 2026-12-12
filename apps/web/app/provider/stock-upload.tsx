'use client';

import {
  STOCK_FILE_CONTENT_TYPES,
  STOCK_FILE_MAX_BYTES,
  type StockFileType,
  type StockImport,
} from '@booknearbuy/shared';
import { Button, CheckboxField, formatAge, useToast } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { uploadFile } from '../../lib/auth-client';

const typeOf = (name: string): StockFileType | null => {
  const ext = name.toLowerCase().split('.').pop();
  return ext === 'csv' || ext === 'xlsx' ? ext : null;
};

/**
 * A whole stock list at once (N3): a .csv or .xlsx file, read by the worker in the background.
 * The answer comes back in the list below, which refreshes itself while a file is being read.
 */
export function StockUploadForm({ providerId }: { providerId: string }) {
  const router = useRouter();
  const toast = useToast();
  const fileId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('file');
    if (!(file instanceof File) || file.size === 0) {
      setError('Choose your stock file first.');
      return;
    }
    const fileType = typeOf(file.name);
    if (!fileType) {
      setError('Choose a .csv or .xlsx file. Older Excel files (.xls) need saving as .xlsx.');
      return;
    }
    if (file.size > STOCK_FILE_MAX_BYTES) {
      setError('The file is larger than 5 MB. Split it into smaller files.');
      return;
    }
    const params = new URLSearchParams({
      name: file.name.slice(0, 200),
      fullStock: data.get('fullStock') ? 'true' : 'false',
    });
    setBusy(true);
    setError(undefined);
    const result = await uploadFile(
      `portal/places/${providerId}/imports?${params}`,
      file,
      STOCK_FILE_CONTENT_TYPES[fileType],
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.message || 'The file was not sent. Please try again.');
      return;
    }
    form.reset();
    toast({ title: `${file.name} is being read. Results appear below.` });
    router.refresh();
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fileId} className="text-sm font-medium text-ink">
          Stock file (.csv or .xlsx, up to 5,000 books)
        </label>
        <input
          id={fileId}
          name="file"
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="text-sm text-ink file:mr-3 file:h-10 file:cursor-pointer file:rounded-xs file:border file:border-rule-strong file:bg-card file:px-3 file:text-sm file:text-ink"
        />
        <p className="text-sm text-ink-soft">
          Columns: ISBN and Price (in rupees) are needed; Type, Copies, Condition, Rental days, Note
          and Link (this book on your website) are optional.{' '}
          <a
            href="/stock-template.csv"
            download
            className="text-accent-ink underline underline-offset-4"
          >
            Download the template
          </a>
          .
        </p>
      </div>
      <CheckboxField
        name="fullStock"
        label="This file is my full stock list. Mark books that are not in it as out of stock."
      />
      {error && (
        <p role="alert" className="text-sm text-sale-ink">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" variant="secondary" loading={busy}>
          Upload file
        </Button>
      </div>
    </form>
  );
}

const STATUS_TEXT: Record<StockImport['status'], string> = {
  queued: 'Waiting to be read',
  running: 'Being read now',
  done: 'Done',
  failed: 'Could not be read',
};

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

function summary(upload: StockImport): string {
  const parts = [plural(upload.rowsTotal, 'row', 'rows')];
  if (upload.added) parts.push(`${upload.added.toLocaleString('en-IN')} added`);
  if (upload.updated) parts.push(`${upload.updated.toLocaleString('en-IN')} updated`);
  if (upload.waiting) parts.push(`${upload.waiting.toLocaleString('en-IN')} being looked up`);
  if (upload.failed) parts.push(`${upload.failed.toLocaleString('en-IN')} not added`);
  return parts.join(' · ');
}

/** Latest uploads with their results; refreshes every few seconds while one is unfinished. */
export function StockImportList({ imports }: { imports: StockImport[] }) {
  const router = useRouter();
  const pending = imports.some((i) => i.status === 'queued' || i.status === 'running');

  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => router.refresh(), 3_000);
    return () => clearTimeout(timer);
  }, [pending, imports, router]);

  if (!imports.length) return null;
  const now = new Date();
  return (
    <ul className="mt-4 border-t border-rule" aria-live="polite">
      {imports.map((upload) => (
        <li key={upload.id} className="border-b border-rule py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <p className="font-medium text-ink">{upload.fileName}</p>
            <p className="text-ink-soft">
              {formatAge(new Date(upload.createdAt), now)}
              {upload.fullStock ? ' · full stock list' : ''}
            </p>
          </div>
          <p className={upload.status === 'failed' ? 'text-sale-ink' : 'text-ink-soft'}>
            {upload.status === 'done' ? summary(upload) : STATUS_TEXT[upload.status]}
          </p>
          {upload.markedOut > 0 && (
            <p className="text-ink-soft">
              {plural(upload.markedOut, 'book', 'books')} not in the file marked out of stock.
            </p>
          )}
          {upload.note && <p className="text-stale-ink">{upload.note}</p>}
          {upload.problems.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-accent-ink underline underline-offset-4">
                {plural(upload.problems.length, 'row needs', 'rows need')} a look
              </summary>
              <table className="mt-2 w-full text-left">
                <thead className="label-caps text-ink-soft">
                  <tr>
                    <th scope="col" className="w-12 py-1 pr-2 font-normal">
                      Row
                    </th>
                    <th scope="col" className="py-1 pr-2 font-normal">
                      ISBN
                    </th>
                    <th scope="col" className="py-1 font-normal">
                      What to fix
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {upload.problems.map((problem) => (
                    <tr key={`${problem.row}-${problem.message}`} className="align-top">
                      <td className="py-1 pr-2 tabular-nums">{problem.row}</td>
                      <td className="py-1 pr-2 font-mono text-xs break-all sm:break-normal sm:whitespace-nowrap">
                        {problem.isbn ?? '—'}
                      </td>
                      <td className="py-1">{problem.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
