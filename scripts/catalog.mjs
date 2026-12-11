#!/usr/bin/env node
/**
 * Starts and watches catalogue imports through the API's admin routes.
 *
 *   pnpm catalogue seed [target]          seed children's books from Open Library (default 5000)
 *   pnpm catalogue csv <file> [label]     import a catalogue CSV, e.g. seed/catalog/ncert-textbooks.csv
 *   pnpm catalogue isbns <isbn> [...]     look ISBNs up on Open Library
 *   pnpm catalogue reprocess              re-check saved Open Library answers with current rules
 *   pnpm catalogue status                 the latest import runs
 *   pnpm catalogue failed [queue]         jobs that failed every attempt (catalog, catalog-covers, system)
 *   pnpm catalogue places [folder]        PIN codes, then OpenStreetMap places (pnpm places:prepare first)
 *
 * Reads API_URL and ADMIN_API_TOKEN from .env. The API and worker must be running.
 */
import { existsSync, readFileSync } from 'node:fs';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const api = (process.env.API_URL ?? 'http://127.0.0.1:3001') + '/api/v1/admin';
const token = process.env.ADMIN_API_TOKEN;
if (!token) {
  console.error('ADMIN_API_TOKEN is not set. Add it to .env (see .env.example).');
  process.exit(1);
}

async function call(method, path, body, contentType = 'application/json') {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': contentType } : {}) },
    body:
      body === undefined
        ? undefined
        : contentType === 'application/json'
          ? JSON.stringify(body)
          : body,
  }).catch((error) => {
    console.error(`Could not reach the API at ${api}: ${error.message}. Is it running?`);
    process.exit(1);
  });
  const data = await response.json();
  if (!response.ok) {
    console.error(`${response.status}:`, JSON.stringify(data, null, 2));
    process.exit(1);
  }
  return data;
}

const printRun = (run) =>
  console.log(
    `${run.status.padEnd(7)} ${run.label}\n` +
      `        jobs ${run.jobsDone}/${run.jobsTotal} · seen ${run.seen} · added ${run.added} · ` +
      `updated ${run.updated} · skipped ${run.skipped} · failed ${run.failed}\n        id ${run.id}`,
  );

const [command, ...args] = process.argv.slice(2);
switch (command) {
  case 'seed':
    printRun(await call('POST', '/catalog/seed', { target: Number(args[0] ?? 5000) }));
    break;
  case 'csv': {
    if (!args[0]) throw new Error('Usage: pnpm catalogue csv <file> [label]');
    const label = encodeURIComponent(args[1] ?? args[0].split(/[\\/]/).pop());
    printRun(
      await call('POST', `/catalog/csv?label=${label}`, readFileSync(args[0], 'utf8'), 'text/csv'),
    );
    break;
  }
  case 'isbns': {
    const { run, invalid } = await call('POST', '/catalog/isbns', { isbns: args });
    if (run) printRun(run);
    if (invalid.length) console.log(`Not valid ISBNs: ${invalid.join(', ')}`);
    break;
  }
  case 'places': {
    // PIN codes first: the places import labels places without an address from them.
    const folder = args[0] ?? 'data/processed/places';
    const tsv = readFileSync(`${folder}/pincodes.tsv`, 'utf8');
    printRun(await call('POST', '/places/pincodes', tsv, 'text/tab-separated-values'));
    const ndjson = readFileSync(`${folder}/osm-places.ndjson`, 'utf8');
    printRun(await call('POST', '/places?source=osm', ndjson, 'application/x-ndjson'));
    console.log('Queued. Watch with: pnpm catalogue status');
    break;
  }
  case 'reprocess':
    printRun(await call('POST', '/catalog/reprocess'));
    break;
  case 'status':
    for (const run of (await call('GET', '/catalog/imports')).runs) printRun(run);
    break;
  case 'failed': {
    const { jobs } = await call('GET', `/queues/${args[0] ?? 'catalog'}/failed`);
    if (!jobs.length) console.log('No failed jobs.');
    for (const job of jobs)
      console.log(`${job.id} ${job.name} after ${job.attemptsMade} tries: ${job.failedReason}`);
    break;
  }
  default:
    console.log(
      readFileSync(new URL(import.meta.url), 'utf8')
        .split('\n')
        .slice(2, 14)
        .join('\n'),
    );
}
