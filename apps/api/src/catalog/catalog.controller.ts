import {
  getBookBySlug,
  getEditionByIsbn,
  listBooks,
  relatedBooks,
  similarBooks,
  trendingBooks,
  storedCoverPrefix,
  type Database,
  type ObjectStorage,
} from '@booknearbuy/server';
import {
  bookListQuerySchema,
  trendingQuerySchema,
  type BookSummary,
  coverSizeSchema,
  isbn13Schema,
  toIsbn13,
  type BookDetail,
  type BookListResponse,
  type EditionLookupResponse,
} from '@booknearbuy/shared';
import { Controller, Get, Inject, NotFoundException, Param, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { DATABASE, STORAGE } from '../infrastructure/infrastructure.module.js';

const slugSchema = z.string().regex(/^[a-z0-9-]{1,120}$/, 'not a book id');
const coverParamsSchema = z.object({
  editionId: z.uuid(),
  file: z.string().regex(/^(thumb|card|large)\.webp$/, 'must be thumb, card or large .webp'),
});

/** Public, read-only catalogue routes. They read only PostgreSQL and our own storage. */
@Controller()
export class CatalogController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Books for shelves: GET /books?age=8&kind=fiction&limit=12 */
  @Get('books')
  async list(@Query() query: unknown): Promise<BookListResponse> {
    return { books: await listBooks(this.database.db, validate(bookListQuerySchema, query)) };
  }

  /** Most opened lately, from anonymous counts: GET /trending?age=8&days=7 */
  @Get('trending')
  async trending(@Query() query: unknown): Promise<{ books: BookSummary[] }> {
    return { books: await trendingBooks(this.database.db, validate(trendingQuerySchema, query)) };
  }

  /** "Families who opened this also opened": anonymous pairs, overlapping reading ages only. */
  @Get('books/:slug/related')
  async related(@Param('slug') slug: string): Promise<{ books: BookSummary[] }> {
    const book = await getBookBySlug(this.database.db, validate(slugSchema, slug));
    if (!book) throw new NotFoundException('No book with this id');
    return { books: await relatedBooks(this.database.db, book.id) };
  }

  /** "More like this": closest by what the book is about (R3), overlapping reading ages only. */
  @Get('books/:slug/similar')
  async similar(@Param('slug') slug: string): Promise<{ books: BookSummary[] }> {
    const book = await getBookBySlug(this.database.db, validate(slugSchema, slug));
    if (!book) throw new NotFoundException('No book with this id');
    return { books: await similarBooks(this.database.db, book.id) };
  }

  @Get('books/:slug')
  async detail(@Param('slug') slug: string): Promise<BookDetail> {
    const book = await getBookBySlug(this.database.db, validate(slugSchema, slug));
    if (!book) throw new NotFoundException('No book with this id');
    return book;
  }

  /** Accepts the ISBN with or without hyphens, or as ISBN-10. */
  @Get('editions/:isbn')
  async edition(@Param('isbn') isbn: string): Promise<EditionLookupResponse> {
    const isbn13 = validate(isbn13Schema, toIsbn13(isbn) ?? isbn);
    const found = await getEditionByIsbn(this.database.db, isbn13);
    if (!found) throw new NotFoundException('No edition with this ISBN');
    return found;
  }

  /** A stored cover image. Covers rarely change, so browsers and CDNs may keep them a day. */
  @Get('covers/:editionId/:file')
  async cover(
    @Param() params: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const { editionId, file } = validate(coverParamsSchema, params);
    const size = coverSizeSchema.parse(file.replace('.webp', ''));
    const prefix = await storedCoverPrefix(this.database.db, editionId);
    const image = prefix ? await this.storage.get(`${prefix}/${size}.webp`) : null;
    if (!image) throw new NotFoundException('No stored cover for this edition');
    reply.header('content-type', 'image/webp');
    reply.header('cache-control', 'public, max-age=86400, stale-while-revalidate=604800');
    return image.body;
  }
}
