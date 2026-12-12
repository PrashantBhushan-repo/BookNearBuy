'use client';

import { Select } from '@booknearbuy/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

export function EditionPicker({
  editions,
  current,
}: {
  /** `key` is the ISBN-13, or the edition id for editions without one. */
  editions: { key: string; label: string; year: number | null }[];
  current: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Keep the rest of the address (the family's PIN code or point) when switching edition.
  const hrefFor = (key: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('isbn', key);
    return `${pathname}?${params}`;
  };

  return (
    <Select
      label="Edition"
      value={current}
      onValueChange={(key) => router.replace(hrefFor(key), { scroll: false })}
      options={editions.map((edition) => ({
        value: edition.key,
        label: edition.year ? `${edition.label}, ${edition.year}` : edition.label,
      }))}
      className="max-w-xs"
    />
  );
}
