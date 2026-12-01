import { COVER_SIZES } from '@booknearbuy/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { processCover } from '../src/catalog/cover-image.js';
import { readCsv } from '../src/catalog/csv-rows.js';

const header =
  'source,source_ref,title,authors,isbn13,language,publisher,school_class,school_subject,subjects,age_from,age_to';

describe('readCsv', () => {
  it('reads a full row, an ISBN-only row, a skip and an error', () => {
    const rows = readCsv(
      [
        header,
        'ncert,fegp1,Ganita Prakash,,,English,NCERT,6,Mathematics,,,',
        ',,,,978-0-14-333362-3,,,,,,,',
        'shop,b1,Adult Novel,,,English,,,,Literary fiction,18,40',
        'shop,b2,No Language,,,,,,,,,',
      ].join('\n'),
    );

    expect(rows.map((r) => r.type)).toEqual(['book', 'isbn', 'skip', 'error']);
    expect(rows[0]).toMatchObject({
      line: 2,
      book: {
        title: 'Ganita Prakash',
        kind: 'textbook',
        language: 'en',
        schoolClass: 6,
        age: { from: 11, to: 12, source: 'class' },
        editions: [{ isbn13: null, publisher: 'NCERT' }],
      },
    });
    expect(rows[1]).toEqual({ type: 'isbn', line: 3, isbn13: '9780143333623' });
    expect(rows[3]).toMatchObject({ line: 5, reason: expect.stringContaining('language') });
  });

  it('refuses a file with an unknown column, so header typos are caught', () => {
    expect(() => readCsv('title,auther\nMatilda,Roald Dahl')).toThrow(/auther/);
  });

  it('reports a bad ISBN with its line number', () => {
    const [row] = readCsv(`${header}\nshop,b3,Matilda,,9780141365467,en,,,,,,`);
    expect(row).toMatchObject({ type: 'error', line: 2, reason: expect.stringContaining('ISBN') });
  });
});

describe('processCover', () => {
  it('makes three WebP sizes and a blurhash, never enlarging', async () => {
    const source = await sharp({
      create: { width: 400, height: 600, channels: 3, background: '#1f5b45' },
    })
      .jpeg()
      .toBuffer();

    const cover = await processCover(source);

    expect(cover).not.toBeNull();
    expect(cover?.width).toBe(400); // 640 was asked for, but the source is only 400 wide
    expect(cover?.height).toBe(600);
    expect(cover?.blurhash).toMatch(/^[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]{20,}$/);
    const thumb = await sharp(cover?.files.thumb).metadata();
    expect(thumb).toMatchObject({ format: 'webp', width: COVER_SIZES.thumb });
  });

  it('rejects a tiny placeholder image', async () => {
    const pixel = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    expect(await processCover(pixel)).toBeNull();
  });
});
