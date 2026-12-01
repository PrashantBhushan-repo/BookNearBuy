import { describe, expect, it } from 'vitest';
import {
  formatAge,
  formatAuthors,
  formatDistance,
  formatInr,
  formatTravelTime,
  isStale,
} from '../src/lib/format';

describe('formatAuthors', () => {
  it('keeps long author lists short', () => {
    expect(formatAuthors(['Ruskin Bond'])).toBe('Ruskin Bond');
    expect(formatAuthors(['A. P. J. Abdul Kalam', 'Arun Tiwari'])).toBe(
      'A. P. J. Abdul Kalam & Arun Tiwari',
    );
    expect(formatAuthors(['Enid Blyton', 'Julia Donaldson', 'Axel Scheffler'])).toBe(
      'Enid Blyton and 2 others',
    );
  });
});

describe('formatInr', () => {
  it('uses Indian digit grouping and drops zero paise', () => {
    expect(formatInr(180)).toBe('₹180');
    expect(formatInr(124999)).toBe('₹1,24,999');
  });

  it('keeps paise when present', () => {
    expect(formatInr(99.5)).toBe('₹99.50');
  });
});

describe('formatDistance', () => {
  it.each([
    [0.004, '10 m'],
    [0.648, '650 m'],
    [1.44, '1.4 km'],
    [9.96, '10.0 km'],
    [12.4, '12 km'],
  ])('%s km reads as %s', (km, text) => {
    expect(formatDistance(km)).toBe(text);
  });
});

describe('formatTravelTime', () => {
  it.each([
    [0.2, '1 min'],
    [7, '7 min'],
    [60, '1 h'],
    [65, '1 h 5 min'],
  ])('%s minutes reads as %s', (minutes, text) => {
    expect(formatTravelTime(minutes)).toBe(text);
  });
});

describe('formatAge and isStale', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it.each([
    [20_000, 'just now'],
    [12 * 60_000, '12 min ago'],
    [2 * 3_600_000, '2 h ago'],
    [26 * 3_600_000, '1 day ago'],
    [3 * 86_400_000, '3 days ago'],
  ])('%s ms ago reads as %s', (ms, text) => {
    expect(formatAge(ago(ms), now)).toBe(text);
  });

  it('shows a date after a week', () => {
    expect(formatAge(new Date('2026-11-14T09:00:00Z'), now)).toBe('14 Nov');
  });

  it('treats a future timestamp as just now', () => {
    expect(formatAge(new Date(now.getTime() + 60_000), now)).toBe('just now');
  });

  it('marks data older than the limit as stale', () => {
    expect(isStale(ago(25 * 3_600_000), 24, now)).toBe(true);
    expect(isStale(ago(23 * 3_600_000), 24, now)).toBe(false);
  });
});
