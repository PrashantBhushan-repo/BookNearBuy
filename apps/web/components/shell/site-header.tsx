import { SearchField, ThemeToggle, Wordmark, cn } from '@booknearbuy/ui';
import Link from 'next/link';
import { CONTAINER } from '../../lib/layout';
import { getSignedInAccount } from '../../lib/session';
import { AccountMenu } from './account-menu';
import { LocationChip } from './location-chip';
import { MobileNav } from './mobile-nav';
import { PRIMARY_LINKS } from './nav-links';

export async function SiteHeader() {
  const account = await getSignedInAccount();
  return (
    <header className="sticky top-0 z-(--z-header) border-b border-rule bg-paper">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:rounded-xs focus:bg-card focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <div className={cn(CONTAINER, 'flex h-14 items-center gap-3 md:gap-5')}>
        <MobileNav />
        <Link href="/" className="shrink-0 rounded-xs" aria-label="BookNearBuy home">
          <Wordmark />
        </Link>
        <nav aria-label="Main" className="hidden md:block">
          <ul className="flex gap-5 text-sm">
            {PRIMARY_LINKS.slice(1).map((link) => (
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
        <SearchField shortcut className="ml-auto hidden w-full max-w-sm md:block" />
        <LocationChip className="hidden max-w-56 lg:inline-flex" />
        <div className="ml-auto flex items-center md:ml-0">
          <ThemeToggle />
          <AccountMenu account={account} />
        </div>
      </div>
      {/* Small screens: search and location get a row of their own. */}
      <div className={cn(CONTAINER, 'flex flex-col gap-2 pb-3 md:hidden')}>
        <SearchField />
        <LocationChip className="self-start" />
      </div>
      <div className={cn(CONTAINER, 'hidden pb-2 md:block lg:hidden')}>
        <LocationChip />
      </div>
    </header>
  );
}
