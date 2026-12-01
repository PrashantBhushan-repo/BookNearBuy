// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Reads tokens.css and checks WCAG AA for every pair the design uses:
 * 4.5:1 for text, 3:1 for control borders and focus rings.
 */
const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

type Theme = 'light' | 'dark';
const tokens = new Map<string, Record<Theme, string>>();
for (const [, name = '', light = '', dark = ''] of css.matchAll(
  /--([\w-]+):\s*light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)/gi,
)) {
  tokens.set(name, { light, dark });
}

function colour(name: string, theme: Theme): string {
  const value = tokens.get(name)?.[theme];
  if (!value) throw new Error(`Token --${name} is missing from tokens.css`);
  return value;
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ['paper', 'card', 'sunk'];
const TEXT_PAIRS: [string, string[]][] = [
  ['ink', SURFACES],
  ['ink-soft', SURFACES],
  ['accent-ink', [...SURFACES, 'accent-wash']],
  ['sale-ink', [...SURFACES, 'sale-wash']],
  ['stale-ink', [...SURFACES, 'stale-wash']],
  ['on-accent', ['accent', 'accent-hover']],
  ['on-sale', ['sale']],
];
const CONTROL_PAIRS: [string, string[]][] = [
  ['rule-strong', SURFACES],
  ['focus', SURFACES],
];

describe.each<Theme>(['light', 'dark'])('%s theme contrast', (theme) => {
  it.each(TEXT_PAIRS)('%s text is AA (4.5:1) on its backgrounds', (fg, backgrounds) => {
    for (const bg of backgrounds) {
      const ratio = contrast(colour(fg, theme), colour(bg, theme));
      expect(ratio, `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(CONTROL_PAIRS)('%s is visible (3:1) on its backgrounds', (fg, backgrounds) => {
    for (const bg of backgrounds) {
      const ratio = contrast(colour(fg, theme), colour(bg, theme));
      expect(ratio, `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('contrast()', () => {
  it('matches the WCAG reference values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});
