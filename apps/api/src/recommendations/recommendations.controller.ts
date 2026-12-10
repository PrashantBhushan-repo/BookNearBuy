import { findChild, listBooks, summariesByIds, type Database } from '@booknearbuy/server';
import {
  INTEREST_NAMES,
  languageName,
  popularQuerySchema,
  type BookSummary,
  type Child,
  type ChildShelvesResponse,
  type Shelf,
} from '@booknearbuy/shared';
import {
  Controller,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { SessionGuard, type RequestWithAccount } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';
import { profileKey, shelfAgeOf } from './profile-key.js';

const SHELF = 12;
const MAX_INTEREST_SHELVES = 4;

function withTimeout<T>(promise: Promise<T>, ms = 300): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Recommendations, served from lists the ML service precomputed into Redis (stage R2). A request
 * only reads lists and looks up book cards; nothing is trained or scored here. If the lists are
 * not there yet, the catalogue's own popularity is used, so pages always have books.
 */
@Controller('recommendations')
export class RecommendationsController {
  private readonly logger = new Logger(RecommendationsController.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Most suitable books for an age: GET /recommendations/popular?age=8 */
  @Get('popular')
  async popular(
    @Query() query: unknown,
  ): Promise<{ books: BookSummary[]; builtAt: string | null }> {
    const { age, limit } = validate(popularQuerySchema, query);
    const list = await this.readList(`popular:${age}`, limit);
    if (list.ids.length > 0) {
      return { books: await summariesByIds(this.database.db, list.ids), builtAt: list.builtAt };
    }
    return { books: await listBooks(this.database.db, { age, limit }), builtAt: null };
  }

  /**
   * Shelves for one of the signed-in parent's children, from the declared profile only (age,
   * languages, interests, class). Each book appears on one shelf at most. The first, "Picked for
   * <name>", is R5's ranked list for this profile, when the ML service has built it.
   */
  @Get('children/:id')
  @UseGuards(SessionGuard)
  async forChild(
    @Req() request: RequestWithAccount,
    @Param('id') id: string,
  ): Promise<ChildShelvesResponse> {
    const child = request.account
      ? await findChild(this.database.db, request.account.id, validate(z.uuid(), id))
      : null;
    if (!child) throw new NotFoundException('No such child on your account');
    return this.shelvesFor(child);
  }

  private async shelvesFor(child: Child): Promise<ChildShelvesResponse> {
    const age = shelfAgeOf(child);
    const languages = new Set([...child.languages, 'und']);
    const used = new Set<string>();
    const shelves: Shelf[] = [];

    const add = (key: string, title: string, why: string, books: BookSummary[]) => {
      const fresh = books.filter((book) => !used.has(book.id)).slice(0, SHELF);
      fresh.forEach((book) => used.add(book.id));
      if (fresh.length >= 3) shelves.push({ key, title, why, books: fresh });
    };

    const picked = await this.readList(profileKey(child), 40);
    add(
      'picked',
      `Picked for ${child.nickname}`,
      `For this age, in the languages you chose first, ranked by how often books are read and what readers of similar books enjoyed. The interests you ticked have their own shelves below. Nothing ${child.nickname} opens changes it.`,
      await summariesByIds(this.database.db, picked.ids),
    );

    const popular = await this.readList(`popular:${age}`, 60);
    const builtAt = popular.builtAt;
    const popularBooks =
      popular.ids.length > 0
        ? await summariesByIds(this.database.db, popular.ids)
        : await listBooks(this.database.db, { age, limit: 40 });
    add(
      'popular',
      `Popular for age ${age}`,
      'The most-read books for this age, in the languages you chose.',
      popularBooks.filter((book) => languages.has(book.language)),
    );

    for (const interest of child.interests.slice(0, MAX_INTEREST_SHELVES)) {
      const list = await this.readList(`interest:${interest}:${age}`, 30);
      add(
        `interest:${interest}`,
        INTEREST_NAMES[interest],
        `Because you said ${child.nickname} enjoys these.`,
        await summariesByIds(this.database.db, list.ids),
      );
    }

    for (const language of child.languages.filter((l) => l !== 'en')) {
      const list = await this.readList(`lang:${language}:${age}`, 30);
      add(
        `lang:${language}`,
        `In ${languageName(language)}`,
        `Books for this age with an edition in ${languageName(language)}.`,
        await summariesByIds(this.database.db, list.ids),
      );
    }

    if (child.schoolClass) {
      add(
        'class',
        `Class ${child.schoolClass} textbooks`,
        'This year’s NCERT books, in the first language you chose.',
        await listBooks(this.database.db, {
          schoolClass: child.schoolClass,
          language: child.languages[0],
          limit: SHELF,
        }),
      );
    }
    return { shelves, builtAt };
  }

  /** The first `n` ids of a precomputed list, or none if Redis is away or the list is missing. */
  private async readList(
    key: string,
    n: number,
  ): Promise<{ ids: string[]; builtAt: string | null }> {
    try {
      const build = await withTimeout(this.redis.get('rec:current'));
      if (!build) return { ids: [], builtAt: null };
      const [ids, builtAt] = await withTimeout(
        Promise.all([
          this.redis.lrange(`rec:${build}:${key}`, 0, n - 1),
          this.redis.hget(`rec:${build}:meta`, 'built_at'),
        ]),
      );
      return { ids, builtAt };
    } catch (error) {
      this.logger.warn(`Recommendation list ${key} unavailable: ${(error as Error).message}`);
      return { ids: [], builtAt: null };
    }
  }
}
