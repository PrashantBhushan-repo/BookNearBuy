'use client';

import {
  BOARD_NAMES,
  birthYearRange,
  INTEREST_NAMES,
  INTERESTS,
  READING_LEVEL_NAMES,
  READING_LEVELS,
  SCHOOL_BOARDS,
  type Child,
} from '@booknearbuy/shared';
import { Button, CheckboxField, Select, TextField } from '@booknearbuy/ui';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { FormMessage } from '../../../components/account/account-page';
import { callApi, type AuthResult } from '../../../lib/auth-client';

const NONE = 'none';
const LANGUAGES: [string, string][] = [
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['mr', 'Marathi'],
  ['ur', 'Urdu'],
  ['bn', 'Bengali'],
  ['ta', 'Tamil'],
  ['te', 'Telugu'],
  ['kn', 'Kannada'],
  ['ml', 'Malayalam'],
  ['gu', 'Gujarati'],
  ['pa', 'Punjabi'],
  ['sa', 'Sanskrit'],
];

function Group({
  legend,
  hint,
  error,
  children,
}: {
  legend: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      {hint && <p className="text-sm text-ink-soft">{hint}</p>}
      <div className="mt-1 grid gap-x-4 sm:grid-cols-2">{children}</div>
      {error && <p className="text-sm text-sale-ink">{error}</p>}
    </fieldset>
  );
}

/** Add or edit a child. New profiles need the consent box; edits keep the consent already given. */
export function ChildForm({ child }: { child?: Child }) {
  const router = useRouter();
  const editing = Boolean(child);
  const years = birthYearRange();
  const [birthYear, setBirthYear] = useState(child?.birthYear ? String(child.birthYear) : NONE);
  const [schoolClass, setSchoolClass] = useState(
    child?.schoolClass ? String(child.schoolClass) : NONE,
  );
  const [board, setBoard] = useState<string>(child?.schoolBoard ?? NONE);
  const [level, setLevel] = useState<string>(child?.readingLevel ?? NONE);
  const [result, setResult] = useState<AuthResult | null>(null);
  const [busy, setBusy] = useState(false);

  // Errors come back as "child.nickname" when adding and "nickname" when editing.
  const errors = Object.fromEntries(
    Object.entries(result?.fieldErrors ?? {}).map(([key, value]) => [
      key.replace(/^child\./, ''),
      value,
    ]),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      nickname: String(form.get('nickname') ?? ''),
      birthYear: birthYear === NONE ? null : Number(birthYear),
      schoolClass: schoolClass === NONE ? null : Number(schoolClass),
      schoolBoard: board === NONE ? null : board,
      readingLevel: level === NONE ? null : level,
      languages: form.getAll('languages').map(String),
      interests: form.getAll('interests').map(String),
    };
    setBusy(true);
    const answer = editing
      ? await callApi('PUT', `children/${child?.id}`, input)
      : await callApi('POST', 'children', { child: input, consent: form.get('consent') === 'on' });
    setBusy(false);
    setResult(answer);
    if (answer.ok) {
      router.replace('/account');
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      {result && !result.ok && <FormMessage tone="error">{result.message}</FormMessage>}
      <TextField
        label="What do you call them?"
        name="nickname"
        defaultValue={child?.nickname}
        hint="A first name or nickname. Only you see it."
        maxLength={30}
        required
        error={errors.nickname}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Year of birth"
          value={birthYear}
          onValueChange={setBirthYear}
          options={[
            { value: NONE, label: 'Not given' },
            ...Array.from({ length: years.max - years.min + 1 }, (_, i) => {
              const year = String(years.max - i);
              return { value: year, label: year };
            }),
          ]}
        />
        <Select
          label="School class"
          value={schoolClass}
          onValueChange={setSchoolClass}
          options={[
            { value: NONE, label: 'Not given' },
            ...Array.from({ length: 9 }, (_, i) => ({
              value: String(i + 1),
              label: `Class ${i + 1}`,
            })),
          ]}
        />
      </div>
      {errors.birthYear ? (
        <p className="-mt-3 text-sm text-sale-ink">{errors.birthYear}</p>
      ) : (
        <p className="-mt-3 text-sm text-ink-soft">
          One of the two is enough. We use it to pick books for their age.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="School board"
          value={board}
          onValueChange={setBoard}
          options={[
            { value: NONE, label: 'Not given' },
            ...SCHOOL_BOARDS.map((b) => ({ value: b, label: BOARD_NAMES[b] })),
          ]}
        />
        <Select
          label="Reading"
          value={level}
          onValueChange={setLevel}
          options={[
            { value: NONE, label: 'Not given' },
            ...READING_LEVELS.map((l) => ({ value: l, label: READING_LEVEL_NAMES[l] })),
          ]}
        />
      </div>

      <Group legend="Languages they read" error={errors.languages}>
        {LANGUAGES.map(([code, name]) => (
          <CheckboxField
            key={code}
            name="languages"
            value={code}
            label={name}
            defaultChecked={child ? child.languages.includes(code) : code === 'en'}
          />
        ))}
      </Group>

      <Group legend="What they enjoy" hint="Optional. Pick as many as you like.">
        {INTERESTS.map((interest) => (
          <CheckboxField
            key={interest}
            name="interests"
            value={interest}
            label={INTEREST_NAMES[interest]}
            defaultChecked={child?.interests.includes(interest)}
          />
        ))}
      </Group>

      {!editing && (
        <div className="border-t border-rule pt-4">
          <CheckboxField
            name="consent"
            label="As their parent or guardian, I agree that BookNearBuy keeps this profile to choose books for them. I can change or delete it at any time."
            error={errors.consent}
          />
        </div>
      )}

      <Button type="submit" size="lg" disabled={busy} className="self-start">
        {busy ? 'Saving…' : editing ? 'Save changes' : 'Add child'}
      </Button>
    </form>
  );
}
