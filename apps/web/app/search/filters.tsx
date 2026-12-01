'use client';

import { Button, Select, Sheet, SheetContent, SheetTrigger } from '@booknearbuy/ui';
import { SlidersHorizontal } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

const ANY = 'any';

const AGES = [
  { value: ANY, label: 'Any age' },
  ...Array.from({ length: 9 }, (_, i) => ({ value: String(i + 6), label: `Age ${i + 6}` })),
];
const KINDS = [
  { value: ANY, label: 'Any kind' },
  { value: 'fiction', label: 'Stories' },
  { value: 'picture-book', label: 'Picture books' },
  { value: 'non-fiction', label: 'Facts and true stories' },
  { value: 'poetry', label: 'Poems and rhymes' },
  { value: 'comics', label: 'Comics' },
  { value: 'textbook', label: 'School textbooks' },
];
const LANGUAGES = [
  { value: ANY, label: 'Any language' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'mr', label: 'Marathi' },
  { value: 'ur', label: 'Urdu' },
  { value: 'bn', label: 'Bengali' },
  { value: 'ta', label: 'Tamil' },
  { value: 'te', label: 'Telugu' },
  { value: 'kn', label: 'Kannada' },
  { value: 'ml', label: 'Malayalam' },
  { value: 'gu', label: 'Gujarati' },
  { value: 'pa', label: 'Punjabi' },
  { value: 'sa', label: 'Sanskrit' },
];
const CLASSES = [
  { value: ANY, label: 'Any class' },
  ...Array.from({ length: 9 }, (_, i) => ({ value: String(i + 1), label: `Class ${i + 1}` })),
];

const FILTERS = [
  { key: 'age', label: 'Reader’s age', options: AGES },
  { key: 'kind', label: 'Kind of book', options: KINDS },
  { key: 'language', label: 'Language', options: LANGUAGES },
  { key: 'class', label: 'School class', options: CLASSES },
] as const;

/** Each choice updates the address, so a filtered search can be shared or bookmarked. */
function FilterFields() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const active = FILTERS.filter((f) => params.get(f.key));

  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value === ANY) next.delete(key);
    else next.set(key, value);
    next.delete('page'); // new filters start from the first page
    router.push(`${pathname}?${next}`, { scroll: false });
  };

  const clear = () => {
    const next = new URLSearchParams();
    const q = params.get('q');
    if (q) next.set('q', q);
    router.push(`${pathname}?${next}`, { scroll: false });
  };

  return (
    <div className="flex flex-col gap-4">
      {FILTERS.map((filter) => (
        <Select
          key={filter.key}
          label={filter.label}
          options={[...filter.options]}
          value={params.get(filter.key) ?? ANY}
          onValueChange={(value) => change(filter.key, value)}
        />
      ))}
      {active.length > 0 && (
        <Button variant="quiet" size="sm" className="self-start" onClick={clear}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

/** A side column on large screens, a sheet from the bottom on phones. */
export function SearchFilters() {
  return (
    <>
      <div className="hidden lg:block">
        <h2 className="label-caps mb-4 text-ink-soft">Filter</h2>
        <FilterFields />
      </div>
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="secondary" size="sm" className="lg:hidden">
            <SlidersHorizontal aria-hidden />
            Filter
          </Button>
        </SheetTrigger>
        <SheetContent side="bottom" title="Filter results">
          <FilterFields />
        </SheetContent>
      </Sheet>
    </>
  );
}
