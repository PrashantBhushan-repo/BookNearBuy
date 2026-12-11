import { VISIT_MINUTES, type ActivityEvent, type ShelfExperiment } from '@booknearbuy/shared';

const KEY = 'bnb-visit';

/**
 * A random id for this tab's visit, kept in sessionStorage (gone when the tab closes) and
 * replaced after 30 minutes without activity. It is never a cookie and never linked to an
 * account: it only lets us notice books opened together.
 */
function visitId(now = Date.now()): string {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as {
      id: string;
      at: number;
    } | null;
    const id = saved && now - saved.at < VISIT_MINUTES * 60_000 ? saved.id : crypto.randomUUID();
    sessionStorage.setItem(KEY, JSON.stringify({ id, at: now }));
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

/** Sends one anonymous event, unless the browser asks not to be tracked. Never throws. */
export function sendActivity(type: ActivityEvent['type'], workId: string): void {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.globalPrivacyControl) return;
  const event: ActivityEvent = { type, workId, visit: visitId() };
  void fetch('/api/v1/activity', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
    keepalive: true, // still sent if the page is being left, e.g. after a click
  }).catch(() => undefined);
}

/**
 * Counts one click on a shelf in an experiment (R7): only the experiment and the variant are
 * sent, not the book, the visit or anything else. Nothing under Global Privacy Control.
 */
export function sendExperimentClick(experiment: ShelfExperiment): void {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.globalPrivacyControl) return;
  void fetch('/api/v1/experiments/clicks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(experiment),
    keepalive: true,
  }).catch(() => undefined);
}
