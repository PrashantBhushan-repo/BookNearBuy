const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const inrWithPaise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₹1,250 or ₹1,24,999 (Indian grouping). Paise appear only when there are some. */
export function formatInr(amount: number): string {
  return Number.isInteger(amount) ? inr.format(amount) : inrWithPaise.format(amount);
}

/** "Ruskin Bond", "A & B", or "J. K. Rowling and 2 others". */
export function formatAuthors(authors: readonly string[]): string {
  const [first = '', second] = authors;
  if (authors.length <= 1) return first;
  if (authors.length === 2) return `${first} & ${second}`;
  return `${first} and ${authors.length - 1} others`;
}

/** 650 m, 1.4 km, 12 km. Straight-line or road distance, given in kilometres. */
export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 10) return `${(Math.round(km * 10) / 10).toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** 7 min, 1 h 5 min, 2 h. */
export function formatTravelTime(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

/** "just now", "12 min ago", "2 h ago", "3 days ago", then a date: "14 Nov". */
export function formatAge(from: Date, now: Date): string {
  const elapsed = Math.max(0, now.getTime() - from.getTime());
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = Math.floor(elapsed / DAY);
  if (days < 7) return days === 1 ? '1 day ago' : `${days} days ago`;
  return shortDate.format(from);
}

export function isStale(updatedAt: Date, staleAfterHours: number, now: Date): boolean {
  return now.getTime() - updatedAt.getTime() > staleAfterHours * HOUR;
}
