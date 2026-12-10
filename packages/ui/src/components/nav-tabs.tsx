import { cn } from '../lib/cn';
import { AppLink } from './link';

export interface NavTab {
  href: string;
  label: string;
  current: boolean;
}

/**
 * Tabs that are links: each one is its own address, so it can be shared, bookmarked and
 * opened with the back button, and the page is drawn on the server. Looks like `Tabs`; use
 * `Tabs` instead when switching does not change the address.
 */
export function NavTabs({
  tabs,
  label,
  className,
}: {
  tabs: NavTab[];
  /** What the tabs choose between, for screen readers: "Whose books", "Age". */
  label: string;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={className}>
      <ul className="flex gap-6 overflow-x-auto border-b border-rule [scrollbar-width:none]">
        {tabs.map((tab) => (
          <li key={tab.href} className="shrink-0">
            <AppLink
              href={tab.href}
              aria-current={tab.current ? 'page' : undefined}
              className={cn(
                'relative -mb-px block border-b-2 py-2.5 text-sm font-medium',
                'transition-colors duration-(--duration-fast)',
                tab.current
                  ? 'border-accent text-ink'
                  : 'border-transparent text-ink-soft hover:text-ink',
              )}
            >
              {tab.label}
            </AppLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
