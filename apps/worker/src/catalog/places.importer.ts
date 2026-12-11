import {
  addToImportRun,
  fillProviderAreas,
  hideMissingProviders,
  upsertPincodes,
  upsertProviders,
  type Database,
  type ObjectStorage,
} from '@booknearbuy/server';
import {
  pincodeImportRowSchema,
  providerImportRowSchema,
  type ImportPincodesJob,
  type ImportPlacesJob,
  type PincodeImportRow,
  type ProviderImportRow,
} from '@booknearbuy/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE, STORAGE } from './catalog.tokens.js';
import type { ImportSummary } from './catalog.importer.js';

const MAX_LOGGED_PROBLEMS = 20;

/** Splits a file into lines, numbered from 1, without blank ones. */
function lines(text: string): [number, string][] {
  return text
    .split(/\r?\n/)
    .map((line, i): [number, string] => [i + 1, line])
    .filter(([, line]) => line.trim() !== '');
}

/**
 * Places (N1) and PIN codes from files prepared by `pnpm places:prepare` and uploaded through
 * the API. Every row is checked with the same schema the API documents; a bad row is counted and
 * logged, never saved. Saving the same file twice changes nothing.
 */
@Injectable()
export class PlacesImporter {
  private readonly logger = new Logger(PlacesImporter.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** One JSON place per line. Places from this source missing from the file are hidden. */
  async importPlaces(job: ImportPlacesJob): Promise<ImportSummary & { hidden: number }> {
    const text = await this.read(job.objectKey);
    const started = new Date();
    const rows: ProviderImportRow[] = [];
    let failed = 0;
    for (const [line, raw] of lines(text)) {
      const parsed = (() => {
        try {
          return providerImportRowSchema.safeParse(JSON.parse(raw));
        } catch {
          return null;
        }
      })();
      if (parsed?.success && parsed.data.source === job.source) rows.push(parsed.data);
      else failed += this.problem(job.objectKey, line, parsed?.error?.issues[0]?.message, failed);
    }
    const { added, updated } = await upsertProviders(this.database.db, rows, started);
    // Only after a file that parsed cleanly: a broken file must not hide every place.
    const hidden =
      failed === 0 ? await hideMissingProviders(this.database.db, job.source, started) : 0;
    await fillProviderAreas(this.database.db);
    const summary = { seen: rows.length + failed, added, updated, skipped: 0, failed };
    await addToImportRun(this.database.db, job.runId, { ...summary, jobsDone: 1 });
    return { ...summary, hidden };
  }

  /** Tab-separated: pincode, place, district, state, lat, lng. */
  async importPincodes(job: ImportPincodesJob): Promise<ImportSummary> {
    const text = await this.read(job.objectKey);
    const rows: PincodeImportRow[] = [];
    let failed = 0;
    for (const [line, raw] of lines(text)) {
      const [pincode, place, district, state, lat, lng] = raw.split('\t');
      const parsed = pincodeImportRowSchema.safeParse({
        pincode,
        place,
        district: district || null,
        state: state || null,
        lat: Number(lat),
        lng: Number(lng),
      });
      if (parsed.success) rows.push(parsed.data);
      else failed += this.problem(job.objectKey, line, parsed.error.issues[0]?.message, failed);
    }
    const saved = await upsertPincodes(this.database.db, rows);
    await fillProviderAreas(this.database.db);
    const summary = { seen: rows.length + failed, added: saved, updated: 0, skipped: 0, failed };
    await addToImportRun(this.database.db, job.runId, { ...summary, jobsDone: 1 });
    return summary;
  }

  private async read(objectKey: string): Promise<string> {
    const file = await this.storage.get(objectKey);
    if (!file) throw new Error(`File ${objectKey} is missing from storage`);
    return file.body.toString('utf8');
  }

  /** Logs the first few bad rows (enough to fix a file, without flooding the log). */
  private problem(key: string, line: number, reason: string | undefined, soFar: number): number {
    if (soFar < MAX_LOGGED_PROBLEMS) {
      this.logger.warn(`${key} line ${line}: ${reason ?? 'not valid JSON'}`);
    }
    return 1;
  }
}
