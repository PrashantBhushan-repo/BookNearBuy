import type { ProviderSummary } from '@booknearbuy/shared';
import { cn, formatAge } from '@booknearbuy/ui';

const SOURCE_NAMES: Record<string, string> = { osm: 'OpenStreetMap' };

export const sourceName = (source: string) => SOURCE_NAMES[source] ?? source;

/**
 * How fresh the entry is: when we last read it from its source, and when the source last
 * changed it. Places change slowly, but a closed shop is the worst wasted trip, so both show.
 */
export function VerifiedLine({
  place,
  className,
}: {
  place: Pick<ProviderSummary, 'source' | 'sourceUpdatedAt' | 'lastVerifiedAt'>;
  className?: string;
}) {
  const now = new Date();
  const verified = new Date(place.lastVerifiedAt);
  const edited = place.sourceUpdatedAt ? new Date(place.sourceUpdatedAt) : null;
  return (
    <p className={cn('text-xs text-ink-soft', className)}>
      From {sourceName(place.source)}, read{' '}
      <time dateTime={verified.toISOString()}>{formatAge(verified, now)}</time>
      {edited && (
        <>
          {' · last edited there '}
          <time dateTime={edited.toISOString()}>{formatAge(edited, now)}</time>
        </>
      )}
    </p>
  );
}

/** Required credit for the data (ODbL for OpenStreetMap, CC BY 4.0 for GeoNames). */
export function PlacesCredit({ className }: { className?: string }) {
  const link = 'text-accent-ink underline underline-offset-4';
  return (
    <footer
      className={cn('max-w-prose border-t border-rule pt-4 text-xs text-ink-soft', className)}
    >
      <p>
        Map data from{' '}
        <a href="https://www.openstreetmap.org/copyright" className={link}>
          OpenStreetMap
        </a>
        , © OpenStreetMap contributors, available under the{' '}
        <a href="https://opendatacommons.org/licenses/odbl/" className={link}>
          Open Database License
        </a>
        . Our list of places is built from it and is offered under the same licence. PIN code
        locations from{' '}
        <a href="https://www.geonames.org/" className={link}>
          GeoNames
        </a>{' '}
        (CC BY 4.0); each is the middle of the area, so distances from a PIN code are estimates.
      </p>
    </footer>
  );
}
