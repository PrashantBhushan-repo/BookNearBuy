import { createImportRun, type Database } from '@booknearbuy/server';
import { ENRICH_ISBN_JOB } from '@booknearbuy/shared';
import type { Queue } from 'bullmq';

/**
 * Open Library lookups for ISBNs a place lists but we do not have yet. Shared by the portal form,
 * stock files and webhooks through one job id per ISBN, so a book is looked up once however many
 * places or messages mention it.
 */
export class IsbnLookups {
  constructor(
    private readonly database: Database,
    private readonly catalogQueue: Queue,
  ) {}

  /**
   * Queues the ISBNs not asked about before. Answers, per ISBN, whether a lookup is still to
   * come; false when an earlier one already ran and found nothing (asking again will not help).
   */
  async lookUp(isbns: readonly string[], label: string): Promise<Map<string, boolean>> {
    const answer = new Map<string, boolean>();
    const toQueue: string[] = [];
    for (const isbn13 of isbns) {
      const existing = await this.catalogQueue.getJob(`portal-isbn-${isbn13}`);
      const state = existing ? await existing.getState() : null;
      answer.set(isbn13, state !== 'completed' && state !== 'failed');
      if (!existing) toQueue.push(isbn13);
    }
    if (!toQueue.length) return answer;
    const run = await createImportRun(this.database.db, {
      kind: 'isbn',
      label: `${label}: ${toQueue.length} new ISBN${toQueue.length === 1 ? '' : 's'}`,
      jobsTotal: toQueue.length,
    });
    await this.catalogQueue.addBulk(
      toQueue.map((isbn13) => ({
        name: ENRICH_ISBN_JOB,
        data: { runId: run.id, isbn13 },
        opts: { jobId: `portal-isbn-${isbn13}` },
      })),
    );
    return answer;
  }
}
