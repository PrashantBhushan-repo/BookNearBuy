import { cn } from '../lib/cn';

/** The logo is set in type: "Near" in italic green, the way a bookplate would mark it. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('font-display text-lg font-semibold tracking-tight text-ink', className)}>
      Book<span className="font-normal text-accent-ink italic">Near</span>Buy
    </span>
  );
}
