#!/usr/bin/env node
/**
 * Builds seed/catalog/ncert-textbooks.csv from NCERT's public textbook page.
 *
 * NCERT lists its textbooks on https://ncert.nic.in/textbook.php in a script that fills the
 * "book" menu for each class and subject. This reads that list once (one request), keeps
 * classes 1 to 9 (ages 6 to 14) and writes one CSV row per book in the catalogue CSV format.
 * NCERT has no robots.txt; the list is public facts (titles, classes, subjects), and every
 * row links back to NCERT. See docs/DATA_SOURCES.md.
 *
 *   node scripts/build-ncert-csv.mjs              fetch the page
 *   node scripts/build-ncert-csv.mjs page.html    use a saved copy
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const SOURCE_URL = 'https://ncert.nic.in/textbook.php';
const OUT = new URL('../seed/catalog/ncert-textbooks.csv', import.meta.url);

/** Language names NCERT writes in brackets or as the subject. */
const LANGUAGES = {
  english: 'en',
  hindi: 'hi',
  urdu: 'ur',
  marathi: 'mr',
  sanskrit: 'sa',
  punjabi: 'pa',
  gujarati: 'gu',
  gujrati: 'gu',
  bengali: 'bn',
  tamil: 'ta',
  telugu: 'te',
  kannada: 'kn',
  malayalam: 'ml',
  oriya: 'or',
  odia: 'or',
  assamese: 'as',
  nepali: 'ne',
  sindhi: 'sd',
  kashmiri: 'ks',
  konkani: 'kok',
  maithili: 'mai',
  maithli: 'mai',
  dogri: 'doi',
  santhali: 'sat',
  manipuri: 'mni',
  bodo: 'brx',
};
/** The second part of NCERT's book code names the language: "fhgp1" is class 6, Hindi. */
const CODE_LANGUAGES = { e: 'en', h: 'hi', u: 'ur', s: 'sa' };

async function loadPage() {
  const file = process.argv[2];
  if (file) return readFileSync(file, 'utf8');
  const response = await fetch(SOURCE_URL, {
    headers: { 'User-Agent': "BookNearBuy/0.1 (children's book finder)" },
  });
  if (!response.ok) throw new Error(`NCERT answered ${response.status}`);
  return response.text();
}

function parseBooks(html) {
  const books = new Map();
  let schoolClass;
  let subject;
  let current = {};
  for (const raw of html.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('//')) continue; // books NCERT has commented out are withdrawn
    const block = line.match(
      /tclass\.value==(\d+)\)\s*&&\s*\(document\.test\.tsubject\.options\[sind\]\.text=="([^"]+)"/,
    );
    if (block) {
      schoolClass = Number(block[1]);
      subject = block[2].trim();
      current = {};
      continue;
    }
    const text = line.match(/tbook\.options\[(\d+)\]\.text="([^"]+)"/);
    if (text && schoolClass && !text[2].startsWith('..')) current[text[1]] = text[2].trim();
    const value = line.match(
      /tbook\.options\[(\d+)\]\.value="(textbook\.php\?([a-z0-9]+)=[0-9-]+)"/,
    );
    if (value && schoolClass && current[value[1]] && schoolClass <= 9) {
      books.set(value[3], {
        schoolClass,
        subject,
        title: current[value[1]],
        code: value[3],
        link: value[2],
      });
    }
  }
  return [...books.values()];
}

function languageOf(book) {
  const bracket = book.title.match(/\(([^)]+)\)\s*$/);
  if (bracket && LANGUAGES[bracket[1].toLowerCase()]) return LANGUAGES[bracket[1].toLowerCase()];
  if (LANGUAGES[book.subject.toLowerCase()]) return LANGUAGES[book.subject.toLowerCase()];
  return CODE_LANGUAGES[book.code[1]] ?? null;
}

const cleanTitle = (title) =>
  title
    .replace(/\s*\(([^)]+)\)\s*$/, (m, inner) => (LANGUAGES[inner.toLowerCase()] ? '' : m))
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const books = parseBooks(await loadPage());
const rows = [];
let unknownLanguage = 0;
for (const book of books) {
  const language = languageOf(book);
  if (!language) {
    unknownLanguage++;
    continue;
  }
  rows.push([
    'ncert',
    book.code,
    cleanTitle(book.title),
    'NCERT',
    language,
    'NCERT',
    book.schoolClass,
    book.subject,
    `School textbook;${book.subject}`,
    `https://ncert.nic.in/${book.link}`,
  ]);
}
rows.sort((a, b) => a[6] - b[6] || a[7].localeCompare(b[7]) || a[2].localeCompare(b[2]));

const header =
  'source,source_ref,title,authors,language,publisher,school_class,school_subject,subjects,source_url';
mkdirSync(new URL('.', OUT), { recursive: true });
writeFileSync(OUT, [header, ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n');
console.log(
  `Wrote ${rows.length} NCERT textbooks for classes 1 to 9 (${unknownLanguage} skipped: language unknown).`,
);
