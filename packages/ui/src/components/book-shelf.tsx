'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from '../lib/cn';
import { formatAuthors } from '../lib/format';
import { BookCover } from './book-cover';
import { Button } from './button';
import { AppLink } from './link';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

export interface BookShelfProps {
  title: string;
  /** One line on why these books are here, for example "First chapter books for ages 7 to 9". */
  why?: ReactNode;
  /** A link such as "See all", placed beside the heading. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * A horizontal shelf. It scrolls with touch, trackpad, the arrow buttons, or the keyboard:
 * focus the shelf, then use the left and right arrows, Home and End.
 */
export function BookShelf({ title, why, action, children, className }: BookShelfProps) {
  const headingId = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const updateEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setEdges({
      start: el.scrollLeft <= 4,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4,
    });
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateEdges();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateEdges]);

  const scrollPage = (direction: 1 | -1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * el.clientWidth * 0.8,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    if (!el || event.target !== el) return;
    const keys: Record<string, () => void> = {
      ArrowRight: () => scrollPage(1),
      ArrowLeft: () => scrollPage(-1),
      Home: () => el.scrollTo({ left: 0 }),
      End: () => el.scrollTo({ left: el.scrollWidth }),
    };
    const handler = keys[event.key];
    if (!handler) return;
    event.preventDefault();
    handler();
  };

  return (
    <section aria-labelledby={headingId} className={cn('min-w-0', className)}>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 id={headingId} className="font-display text-xl tracking-tight text-ink">
            {title}
          </h2>
          {why && <p className="mt-1 text-sm text-ink-soft">{why}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {action}
          <div className="hidden gap-1 md:flex">
            <Button
              variant="secondary"
              size="icon"
              className="size-8"
              aria-label={`Scroll ${title} back`}
              disabled={edges.start}
              onClick={() => scrollPage(-1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="secondary"
              size="icon"
              className="size-8"
              aria-label={`Scroll ${title} forward`}
              disabled={edges.end}
              onClick={() => scrollPage(1)}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        role="group"
        aria-label={`${title}: books, scroll sideways`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={updateEdges}
        className={cn(
          '-mx-4 mt-4 overflow-x-auto overscroll-x-contain px-4 pt-2 pb-4 sm:mx-0 sm:px-0',
          'snap-x snap-mandatory scroll-px-4 sm:scroll-px-0 [scrollbar-width:thin]',
          'focus-visible:outline-offset-4',
        )}
      >
        <ul className="flex w-max items-start gap-5 sm:gap-6">{children}</ul>
      </div>
      {/* The plank the books stand on. */}
      <div
        aria-hidden
        className="h-1.5 rounded-xs border-t border-rule-strong/60 bg-sunk shadow-[0_6px_10px_-8px_var(--shadow-color)]"
      />
    </section>
  );
}

export interface ShelfBookProps {
  href: string;
  title: string;
  authors: readonly string[];
  coverSrc?: string | null;
  /** Language of the title and authors when not English, for example "hi". */
  lang?: string;
  /** A short fact in green, for example "Borrow free · 1.4 km". */
  meta?: ReactNode;
}

export function ShelfBook({ href, title, authors, coverSrc, lang, meta }: ShelfBookProps) {
  return (
    <li className="w-28 shrink-0 snap-start sm:w-32">
      <AppLink href={href} className="group block rounded-xs focus-visible:outline-offset-4">
        <motion.div
          whileHover={{ y: -5 }}
          transition={{ duration: 0.18, ease: [0.25, 1, 0.5, 1] }}
          className="origin-bottom"
        >
          <BookCover
            title={title}
            authors={authors}
            src={coverSrc}
            lang={lang}
            decorative
            className="w-full shadow-lift"
          />
        </motion.div>
        <p
          lang={lang}
          className="mt-3 font-display text-base leading-snug text-ink line-clamp-2 group-hover:underline group-hover:decoration-rule-strong group-hover:underline-offset-4"
        >
          {title}
        </p>
        <p lang={lang} className="mt-0.5 text-sm text-ink-soft line-clamp-2">
          {formatAuthors(authors)}
        </p>
        {meta && <p className="tabular mt-1 text-xs font-medium text-accent-ink">{meta}</p>}
      </AppLink>
    </li>
  );
}
