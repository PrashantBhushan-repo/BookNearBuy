'use client';

import { Button, Select, Sheet, SheetContent, SheetTrigger } from '@booknearbuy/ui';
import { SlidersHorizontal } from 'lucide-react';

const LANGUAGES = [
  { value: 'any', label: 'Any language' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'mr', label: 'Marathi' },
];
const FORMATS = [
  { value: 'any', label: 'Any format' },
  { value: 'paperback', label: 'Paperback' },
  { value: 'hardcover', label: 'Hardcover' },
];
const YEARS = [
  { value: 'any', label: 'Any year' },
  { value: '2020', label: '2020 or later' },
  { value: '2010', label: '2010 or later' },
  { value: '2000', label: '2000 or later' },
];

function FilterFields() {
  return (
    <div className="flex flex-col gap-4">
      <Select label="Language" options={LANGUAGES} defaultValue="any" />
      <Select label="Format" options={FORMATS} defaultValue="any" />
      <Select label="Published" options={YEARS} defaultValue="any" />
      <p className="text-xs text-ink-soft">Filters arrive with real search.</p>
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
