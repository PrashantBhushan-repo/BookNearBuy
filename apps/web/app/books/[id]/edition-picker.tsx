'use client';

import { Select } from '@booknearbuy/ui';
import { usePathname, useRouter } from 'next/navigation';

export function EditionPicker({
  editions,
  current,
}: {
  editions: { isbn13: string; label: string; year: number }[];
  current: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <Select
      label="Edition"
      value={current}
      onValueChange={(isbn) => router.replace(`${pathname}?isbn=${isbn}`, { scroll: false })}
      options={editions.map((edition) => ({
        value: edition.isbn13,
        label: `${edition.label}, ${edition.year}`,
      }))}
      className="max-w-xs"
    />
  );
}
