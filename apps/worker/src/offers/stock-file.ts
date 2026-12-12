import {
  STOCK_FILE_MAX_ROWS,
  offerInputSchema,
  toIsbn13,
  type OfferCondition,
  type OfferType,
  type StockFileType,
  type StockImportProblem,
} from '@booknearbuy/shared';
import { parse } from 'csv-parse/sync';
import { readSheet } from 'read-excel-file/node';

/**
 * Reading a shop's stock spreadsheet (N3). Shops make these by hand or export them from billing
 * software, so column names, prices and yes/no values come in many spellings. Everything is
 * matched loosely here, then checked with the same schema the portal form uses.
 */

type Field =
  | 'isbn'
  | 'type'
  | 'price'
  | 'deposit'
  | 'rentalDays'
  | 'condition'
  | 'copies'
  | 'inStock'
  | 'note'
  | 'url';

/** Header text, lower-cased with everything but letters and digits removed, to a field. */
const HEADER_ALIASES: Record<string, Field> = {
  isbn: 'isbn',
  isbn13: 'isbn',
  isbn10: 'isbn',
  isbnno: 'isbn',
  ean: 'isbn',
  ean13: 'isbn',
  barcode: 'isbn',
  type: 'type',
  offertype: 'type',
  howfamiliesgetit: 'type',
  newused: 'type',
  price: 'price',
  pricers: 'price',
  priceinr: 'price',
  pricerupees: 'price',
  mrp: 'price',
  sellingprice: 'price',
  saleprice: 'price',
  ourprice: 'price',
  rate: 'price',
  rent: 'price',
  fee: 'price',
  deposit: 'deposit',
  depositrs: 'deposit',
  securitydeposit: 'deposit',
  rentaldays: 'rentalDays',
  rentdays: 'rentalDays',
  loandays: 'rentalDays',
  days: 'rentalDays',
  condition: 'condition',
  copies: 'copies',
  qty: 'copies',
  quantity: 'copies',
  stock: 'copies',
  stockqty: 'copies',
  count: 'copies',
  instock: 'inStock',
  available: 'inStock',
  availability: 'inStock',
  note: 'note',
  notes: 'note',
  remarks: 'note',
  comment: 'note',
  url: 'url',
  link: 'url',
  weblink: 'url',
  productlink: 'url',
  producturl: 'url',
  bookurl: 'url',
};

const TYPE_WORDS: Record<string, OfferType> = {
  new: 'new',
  buy: 'new',
  sale: 'new',
  sell: 'new',
  used: 'used',
  secondhand: 'used',
  old: 'used',
  preowned: 'used',
  borrow: 'borrow',
  lend: 'borrow',
  loan: 'borrow',
  library: 'borrow',
  rent: 'rent',
  rental: 'rent',
  hire: 'rent',
};

const CONDITION_WORDS: Record<string, OfferCondition> = {
  likenew: 'like-new',
  asnew: 'like-new',
  excellent: 'like-new',
  verygood: 'good',
  good: 'good',
  fair: 'fair',
  acceptable: 'fair',
  worn: 'fair',
  poor: 'fair',
};

const YES = new Set(['yes', 'y', 'true', '1', 'available', 'instock']);
const NO = new Set(['no', 'n', 'false', '0', 'out', 'outofstock', 'sold', 'soldout', 'na']);

const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export type Cell = string | number | boolean | Date | null | undefined;

export interface StockRow {
  /** Row in the spreadsheet, header = 1. */
  row: number;
  isbn13: string;
  type: OfferType;
  pricePaise: number;
  depositPaise: number | null;
  rentalDays: number | null;
  condition: OfferCondition | null;
  copies: number | null;
  inStock: boolean;
  note: string | null;
  /** This book on the place's own website (N7). */
  url: string | null;
}

export interface ParsedStockFile {
  rows: StockRow[];
  problems: StockImportProblem[];
  /** Data rows read (blank rows not counted). */
  total: number;
  /** Rows that could not be used. */
  failed: number;
}

export class StockFileError extends Error {}

const text = (cell: Cell): string => {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell).trim();
};

/** "₹ 1,299.50", "Rs. 299/-", 299 → paise. Null when empty; NaN when not a price. */
export function readRupees(cell: Cell): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? Math.round(cell * 100) : NaN;
  const raw = text(cell)
    .replace(/^(₹|rs\.?|inr)\s*/i, '')
    .replace(/\/-$/, '')
    .replace(/,/g, '')
    .trim();
  if (!raw) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw)) return NaN;
  return Math.round(Number(raw) * 100);
}

/**
 * An ISBN cell. Excel often stores ISBNs as numbers, which is fine when whole; but a CSV saved
 * from Excel may hold "9.78014E+12", where the last digits are already lost.
 */
export function readIsbn(cell: Cell): { isbn13: string } | { error: string } {
  const raw = typeof cell === 'number' && Number.isInteger(cell) ? String(cell) : text(cell);
  if (!raw) return { error: 'The ISBN is empty.' };
  if (/^\d(\.\d+)?e\+\d+$/i.test(raw)) {
    return {
      error:
        `"${raw}" lost its last digits when the spreadsheet turned the ISBN into a number. ` +
        'Format the ISBN column as Text and type the full 13 digits.',
    };
  }
  const isbn13 = toIsbn13(raw);
  return isbn13
    ? { isbn13 }
    : { error: `"${raw}" is not a valid ISBN. Check the digits above the barcode.` };
}

function readCount(cell: Cell): number | null | 'bad' {
  const raw = text(cell);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 'bad';
}

/** "MRP (Rs)", "Price in ₹", "Price INR": a known name, perhaps followed by its unit. */
function fieldOf(header: string): Field | undefined {
  const name = key(header);
  return (
    HEADER_ALIASES[name] ??
    HEADER_ALIASES[key(header.replace(/(in)?\s*\(?(₹|rs\.?|inr|rupees)\)?\s*$/i, ''))]
  );
}

/** Maps each column of the header row to a field. */
function mapHeader(header: Cell[]): Map<number, Field> {
  const columns = new Map<number, Field>();
  header.forEach((cell, index) => {
    const field = fieldOf(text(cell));
    if (field && ![...columns.values()].includes(field)) columns.set(index, field);
  });
  if (![...columns.values()].includes('isbn')) {
    throw new StockFileError(
      'The first row must name the columns, and one of them must be "ISBN". Download the ' +
        'template to see the layout.',
    );
  }
  if (![...columns.values()].includes('price')) {
    throw new StockFileError('The first row needs a "Price" column (in rupees).');
  }
  return columns;
}

/** Reads one data row into an offer, or says what is wrong with it. */
function readRow(
  row: number,
  cells: Cell[],
  columns: Map<number, Field>,
): StockRow | StockImportProblem {
  const value = (field: Field): Cell => {
    for (const [index, f] of columns) if (f === field) return cells[index];
    return undefined;
  };
  const isbn = readIsbn(value('isbn'));
  if ('error' in isbn) return { row, isbn: text(value('isbn')) || null, message: isbn.error };
  const fail = (message: string): StockImportProblem => ({ row, isbn: isbn.isbn13, message });

  const typeText = key(text(value('type')));
  const type: OfferType | undefined = typeText ? TYPE_WORDS[typeText] : 'new';
  if (!type) {
    return fail(`"${text(value('type'))}" is not a type we know. Use new, used, borrow or rent.`);
  }

  const pricePaise = readRupees(value('price'));
  if (pricePaise === null) return fail('The price is empty. Use 0 for a free library loan.');
  if (Number.isNaN(pricePaise)) {
    return fail(`"${text(value('price'))}" is not a price. Write rupees, for example 299.`);
  }
  const depositPaise = readRupees(value('deposit'));
  if (Number.isNaN(depositPaise)) {
    return fail(`"${text(value('deposit'))}" is not an amount of rupees.`);
  }

  const days = readCount(value('rentalDays'));
  if (days === 'bad') return fail(`"${text(value('rentalDays'))}" is not a number of days.`);
  const copies = readCount(value('copies'));
  if (copies === 'bad') return fail(`"${text(value('copies'))}" is not a number of copies.`);

  const conditionText = key(text(value('condition')));
  const condition = conditionText ? CONDITION_WORDS[conditionText] : undefined;
  if (conditionText && !condition) {
    return fail(
      `"${text(value('condition'))}" is not a condition we know. Use like new, good or fair.`,
    );
  }

  const stockText = key(text(value('inStock')));
  let inStock: boolean;
  if (!stockText) inStock = copies === null ? true : copies > 0;
  else if (YES.has(stockText)) inStock = true;
  else if (NO.has(stockText)) inStock = false;
  else return fail(`"${text(value('inStock'))}" should be yes or no.`);

  const checked = offerInputSchema.safeParse({
    isbn: isbn.isbn13,
    type,
    pricePaise,
    depositPaise,
    rentalDays: type === 'rent' ? days : null,
    condition: type === 'used' ? (condition ?? null) : null,
    copies,
    inStock,
    note: text(value('note')).slice(0, 140) || null,
    url: text(value('url')) || null,
  });
  if (!checked.success) {
    const issue = checked.error.issues[0];
    const field = issue?.path[0];
    if (field === 'rentalDays') return fail('A rental needs a "Rental days" value, such as 14.');
    if (field === 'condition')
      return fail('A used copy needs a condition: like new, good or fair.');
    if (field === 'url')
      return fail('The link should be a web address starting with https://, or left empty.');
    return fail(issue?.message ?? 'This row could not be read.');
  }
  const o = checked.data;
  return {
    row,
    isbn13: isbn.isbn13,
    type: o.type,
    pricePaise: o.pricePaise,
    depositPaise: o.depositPaise,
    rentalDays: o.rentalDays,
    condition: o.condition,
    copies: o.copies,
    inStock: o.inStock,
    note: o.note,
    url: o.url,
  };
}

/** Comma, semicolon (Excel in some regions) or tab: whichever the header line uses most. */
function guessDelimiter(firstLine: string): string {
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0]?.[0] ?? ',';
}

/** A spreadsheet row with the number the shop sees for it (the first row is 1). */
type NumberedRow = readonly [number, Cell[]];

async function readCells(body: Buffer, type: StockFileType): Promise<NumberedRow[]> {
  if (type === 'xlsx') {
    try {
      const sheet = (await readSheet(body)) as Cell[][];
      return sheet.map((cells, i) => [i + 1, cells] as const);
    } catch {
      throw new StockFileError(
        'This is not an Excel (.xlsx) file we can open. Save it again as .xlsx or .csv.',
      );
    }
  }
  const content = body.toString('utf8');
  const firstLine = content.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  try {
    // Blank lines stay as empty records, and a quoted cell with a line break is still one
    // record, so record order is the row number Excel shows for the same file.
    const records = parse(content, {
      bom: true,
      delimiter: guessDelimiter(firstLine),
      relax_column_count: true,
      relax_quotes: true,
    }) as string[][];
    return records.map((cells, i) => [i + 1, cells] as const);
  } catch (error) {
    throw new StockFileError(`The CSV file could not be read: ${(error as Error).message}`);
  }
}

const isBlank = (cells: Cell[]) => cells.every((cell) => text(cell) === '');

/**
 * Reads a whole file. Bad rows are listed with their spreadsheet row number; the same ISBN and
 * type twice keeps the later row and says so. Throws StockFileError when the file as a whole
 * cannot be used (no ISBN column, not a spreadsheet, too many rows).
 */
export async function parseStockFile(body: Buffer, type: StockFileType): Promise<ParsedStockFile> {
  const rows = (await readCells(body, type)).filter(([, cells]) => !isBlank(cells));
  const [header, ...data] = rows;
  if (!header) throw new StockFileError('The file is empty.');
  const columns = mapHeader(header[1]);

  if (data.length > STOCK_FILE_MAX_ROWS) {
    throw new StockFileError(
      `The file has ${data.length.toLocaleString('en-IN')} rows; the limit is ` +
        `${STOCK_FILE_MAX_ROWS.toLocaleString('en-IN')}. Split it into smaller files.`,
    );
  }

  const byOffer = new Map<string, StockRow>();
  const problems: StockImportProblem[] = [];
  let failed = 0;
  for (const [row, rowCells] of data) {
    const result = readRow(row, rowCells, columns);
    if ('message' in result) {
      problems.push(result);
      failed += 1;
      continue;
    }
    const offerKey = `${result.isbn13}:${result.type}`;
    const earlier = byOffer.get(offerKey);
    if (earlier) {
      problems.push({
        row,
        isbn: result.isbn13,
        message: `Same ISBN and type as row ${earlier.row}; this later row was used.`,
      });
    }
    byOffer.set(offerKey, result);
  }
  return { rows: [...byOffer.values()], problems, total: data.length, failed };
}
