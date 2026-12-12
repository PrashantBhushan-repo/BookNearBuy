import { Wordmark, cn } from '@booknearbuy/ui';
import Link from 'next/link';
import { CONTAINER } from '../../lib/layout';
import { FOOTER_LINKS } from './nav-links';

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-rule">
      <div className={cn(CONTAINER, 'grid gap-8 py-10 md:grid-cols-[1fr_auto]')}>
        <div className="max-w-xl">
          <Wordmark className="text-base" />
          <p className="mt-2 text-sm text-ink-soft">
            BookNearBuy finds books for children aged 6 to 14 and the nearest, cheapest way to get
            each one: borrow it, buy it new or used, or rent it. We don&rsquo;t sell books or take
            payments. We send you to the library or shop that has it.
          </p>
          <p className="mt-3 text-xs text-ink-soft">
            Prices and stock come from the libraries, shops and sellers themselves, and every card
            says when they last confirmed it. Call a shop before a special trip.
          </p>
        </div>
        <nav aria-label="Footer">
          <ul className="flex flex-col gap-2 text-sm">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
