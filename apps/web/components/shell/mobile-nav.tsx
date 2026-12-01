'use client';

import { Button, Sheet, SheetContent, SheetTrigger } from '@booknearbuy/ui';
import { Menu as MenuIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { FOOTER_LINKS, PRIMARY_LINKS } from './nav-links';

export function MobileNav() {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="quiet" size="icon" aria-label="Open menu" className="-ml-2 md:hidden">
          <MenuIcon aria-hidden className="text-ink" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" title="BookNearBuy">
        <nav aria-label="Main">
          <ul className="border-t border-rule">
            {PRIMARY_LINKS.map((link) => (
              <li key={link.href} className="border-b border-rule">
                <Link
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="block py-3 font-display text-lg text-ink"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          <ul className="mt-6 flex flex-col gap-2 text-sm">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </SheetContent>
    </Sheet>
  );
}
