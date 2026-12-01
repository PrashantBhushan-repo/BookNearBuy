'use client';

import { Select } from '@booknearbuy/ui';
import { usePathname, useRouter } from 'next/navigation';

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

  return (
    <Select
      label="Edition"
      value={current}
      onValueChange={(key) => router.replace(`${pathname}?isbn=${key}`, { scroll: false })}
      options={editions.map((edition) => ({
        value: edition.key,
        label: edition.year ? `${edition.label}, ${edition.year}` : edition.label,
      }))}
      className="max-w-xs"
    />
  );
}
