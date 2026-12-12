import { describe, expect, it } from 'vitest';
import writeExcelFile from 'write-excel-file/node';
import { StockFileError, parseStockFile, readIsbn, readRupees } from '../src/offers/stock-file.js';

const MATILDA = '9780141365466';
const WIMPY = '9780810994553';
const TOOK = '9780544551534';

const csv = (text: string) => parseStockFile(Buffer.from(text, 'utf8'), 'csv');

describe('reading prices and ISBNs', () => {
  it('reads rupees the way shops write them', () => {
    expect(readRupees('299')).toBe(29_900);
    expect(readRupees('₹ 1,299.50')).toBe(129_950);
    expect(readRupees('Rs. 99/-')).toBe(9_900);
    expect(readRupees(45.5)).toBe(4_550);
    expect(readRupees('')).toBeNull();
    expect(readRupees('two hundred')).toBeNaN();
  });

  it('accepts ISBN-10, hyphens and whole numbers from Excel', () => {
    expect(readIsbn('978-0-14-136546-6')).toEqual({ isbn13: MATILDA });
    expect(readIsbn(9780141365466)).toEqual({ isbn13: MATILDA });
    expect(readIsbn('0141365463')).toEqual({ isbn13: MATILDA });
  });

  it('explains an ISBN that Excel turned into 9.78E+12', () => {
    const result = readIsbn('9.78014E+12');
    expect('error' in result && result.error).toMatch(/lost its last digits/);
  });
});

describe('parseStockFile (CSV)', () => {
  it('matches loose column names and fills defaults', async () => {
    const file = await csv(
      [
        'Barcode,MRP (Rs),Qty,Type,Condition,Remarks',
        `${MATILDA},299,4,,,`,
        `${TOOK},120,1,second hand,Very good,Name inside`,
        `${WIMPY},350,0,new,,`,
      ].join('\r\n'),
    );
    expect(file).toMatchObject({ total: 3, failed: 0, problems: [] });
    expect(file.rows).toEqual([
      expect.objectContaining({ row: 2, isbn13: MATILDA, type: 'new', pricePaise: 29_900 }),
      expect.objectContaining({
        row: 3,
        type: 'used',
        condition: 'good',
        note: 'Name inside',
        inStock: true,
      }),
      // No "in stock" column: zero copies means out of stock.
      expect.objectContaining({ row: 4, copies: 0, inStock: false }),
    ]);
  });

  it('reads a link to the book on the shop site, and explains a bad one (N7)', async () => {
    const file = await csv(
      [
        'ISBN,Price,Product link',
        `${MATILDA},299,https://kite.example/matilda`,
        `${WIMPY},350,`,
        `${TOOK},120,kite.example/took`,
      ].join('\n'),
    );
    expect(file.rows.map((r) => [r.isbn13, r.url])).toEqual([
      [MATILDA, 'https://kite.example/matilda'],
      [WIMPY, null],
    ]);
    expect(file.problems).toEqual([
      expect.objectContaining({ row: 4, message: expect.stringMatching(/starting with https/) }),
    ]);
  });

  it('reads semicolon files and a byte order mark, as Excel saves them in some regions', async () => {
    const file = await csv(`\uFEFFISBN;Price\n${MATILDA};"1.299,00"\n${WIMPY};350\n`);
    expect(file.rows.map((r) => r.isbn13)).toEqual([WIMPY]);
    expect(file.problems).toEqual([
      expect.objectContaining({ row: 2, message: expect.stringMatching(/not a price/) }),
    ]);
  });

  it('lists each bad row with its spreadsheet row number and a fix', async () => {
    const file = await csv(
      [
        'ISBN,Type,Price,Rental days',
        '12345,new,100,',
        `${MATILDA},swap,100,`,
        '',
        `${WIMPY},rent,30,`,
        `${TOOK},used,,`,
      ].join('\n'),
    );
    expect(file.total).toBe(4);
    expect(file.failed).toBe(4);
    expect(file.problems.map((p) => [p.row, p.message])).toEqual([
      [2, expect.stringMatching(/not a valid ISBN/)],
      [3, expect.stringMatching(/new, used, borrow or rent/)],
      [5, expect.stringMatching(/Rental days/)],
      [6, expect.stringMatching(/price is empty/)],
    ]);
  });

  it('keeps the later row when an ISBN and type repeat, and says so', async () => {
    const file = await csv(`ISBN,Price\n${MATILDA},299\n${MATILDA},250\n${MATILDA},5,\n`);
    expect(file.rows).toEqual([expect.objectContaining({ row: 4, pricePaise: 500 })]);
    expect(file.problems).toHaveLength(2);
    expect(file.failed).toBe(0);
  });

  it('refuses a file without an ISBN or a price column', async () => {
    await expect(csv('Title,Price\nMatilda,299\n')).rejects.toThrow(StockFileError);
    await expect(csv(`ISBN,Copies\n${MATILDA},2\n`)).rejects.toThrow(/Price/);
    await expect(csv('\n\n')).rejects.toThrow(/empty/);
  });
});

describe('parseStockFile (Excel)', () => {
  it('reads an .xlsx sheet, with ISBNs stored as numbers', async () => {
    const body = await writeExcelFile([
      ['ISBN', 'Selling price', 'Stock', 'Available'],
      [Number(MATILDA), 299, 4, 'yes'],
      [WIMPY, 350.5, 2, 'no'],
    ]).toBuffer();
    const file = await parseStockFile(body, 'xlsx');
    expect(file.problems).toEqual([]);
    expect(file.rows).toEqual([
      expect.objectContaining({ row: 2, isbn13: MATILDA, pricePaise: 29_900, inStock: true }),
      expect.objectContaining({ row: 3, isbn13: WIMPY, pricePaise: 35_050, inStock: false }),
    ]);
  });

  it('says so when the file is not really a workbook', async () => {
    await expect(parseStockFile(Buffer.from('not a zip'), 'xlsx')).rejects.toThrow(/Excel/);
  });
});
