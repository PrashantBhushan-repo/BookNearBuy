'use client';

import { useState } from 'react';
import { cn } from '../lib/cn';

/**
 * Printed cloth colours for covers we don't have an image for. They are the same in both
 * themes, like a real book. Each pair is checked for 4.5:1 contrast in the tests.
 */
export const COVER_PALETTES = [
  { name: 'library green', background: '#1f5b45', ink: '#f1eadb' },
  { name: 'oxblood', background: '#6b2a22', ink: '#f1e3d3' },
  { name: 'slate', background: '#2c3a40', ink: '#e9e2d2' },
  { name: 'mustard', background: '#c99a2e', ink: '#1e1b16' },
  { name: 'clay', background: '#a4583a', ink: '#fbf3e6' },
  { name: 'bone', background: '#e6dcc8', ink: '#2a2620' },
  { name: 'charcoal', background: '#2a2724', ink: '#e8c77a' },
  { name: 'moss', background: '#5e6b3a', ink: '#f6f0df' },
] as const;

const LAYOUTS = ['cloth', 'band', 'classic'] as const;
export type CoverLayout = (typeof LAYOUTS)[number];

/** FNV-1a: a small, stable hash, so a book always gets the same typographic cover. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

export function typographicCoverStyle(title: string, authors: readonly string[]) {
  const seed = hash(`${title}|${authors[0] ?? ''}`);
  return {
    palette: COVER_PALETTES[seed % COVER_PALETTES.length] ?? COVER_PALETTES[0],
    layout: LAYOUTS[Math.floor(seed / COVER_PALETTES.length) % LAYOUTS.length] ?? LAYOUTS[0],
  };
}

const WIDTHS = {
  thumb: 'w-14',
  card: 'w-32',
  large: 'w-44 sm:w-56',
} as const;

export interface BookCoverProps {
  title: string;
  authors: readonly string[];
  /** Our own stored cover (never a link to another site). Falls back if missing or broken. */
  src?: string | null;
  size?: keyof typeof WIDTHS;
  /** Set when the title is already shown next to the cover, so it isn't read twice. */
  decorative?: boolean;
  /** Language of the title and authors when not English, for example "hi". */
  lang?: string;
  className?: string;
}

export function BookCover({
  title,
  authors,
  src,
  size = 'card',
  decorative = false,
  lang,
  className,
}: BookCoverProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src) && !failed;

  return (
    <div
      className={cn(
        '@container relative aspect-[2/3] shrink-0 overflow-hidden rounded-xs bg-sunk',
        WIDTHS[size],
        className,
      )}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : `Cover of ${title}`}
      aria-hidden={decorative || undefined}
    >
      {showImage ? (
        <img
          src={src ?? undefined}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <TypographicCover title={title} authors={authors} lang={lang} />
      )}
      {/* The spine: a soft shadow down the left edge, as on a real hardback. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-[7%] bg-linear-to-r from-[rgb(0_0_0/0.28)] via-[rgb(0_0_0/0.08)] to-transparent"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-[7%] w-px bg-[rgb(255_255_255/0.12)]"
      />
    </div>
  );
}

function TypographicCover({
  title,
  authors,
  lang,
}: {
  title: string;
  authors: readonly string[];
  lang?: string;
}) {
  const { palette, layout } = typographicCoverStyle(title, authors);
  // A cover has room for one or two names; longer lists keep the first author only.
  const author = authors.length > 2 ? (authors[0] ?? '') : authors.join(' & ');

  return (
    <div
      data-testid="typographic-cover"
      data-layout={layout}
      lang={lang}
      className="flex size-full flex-col py-[11cqi] pr-[9cqi] pl-[14cqi]"
      style={{ backgroundColor: palette.background, color: palette.ink }}
    >
      {layout === 'cloth' && (
        <>
          <p className="font-display text-[12.5cqi] leading-[1.08] font-medium [text-wrap:balance] line-clamp-6">
            {title}
          </p>
          <span className="mt-[7cqi] h-px w-[30%] bg-current opacity-60" />
          <p className="mt-auto text-[7.5cqi] font-medium tracking-[0.12em] uppercase opacity-90 line-clamp-2">
            {author}
          </p>
        </>
      )}
      {layout === 'band' && (
        <>
          <p className="text-[7cqi] tracking-[0.14em] uppercase opacity-90 line-clamp-2">
            {author}
          </p>
          <div className="-mr-[9cqi] mt-[14cqi] border-y border-current/40 py-[6cqi] pr-[9cqi]">
            <p className="font-display text-[12cqi] leading-[1.08] [text-wrap:balance] italic line-clamp-5">
              {title}
            </p>
          </div>
        </>
      )}
      {layout === 'classic' && (
        <div className="flex h-full flex-col items-center justify-center text-center">
          <span className="h-px w-[40%] bg-current opacity-50" />
          <p className="my-[8cqi] font-display text-[12cqi] leading-[1.1] [text-wrap:balance] line-clamp-6">
            {title}
          </p>
          <span className="h-px w-[40%] bg-current opacity-50" />
          <p className="mt-[8cqi] text-[7cqi] tracking-[0.12em] uppercase opacity-90 line-clamp-2">
            {author}
          </p>
        </div>
      )}
    </div>
  );
}
