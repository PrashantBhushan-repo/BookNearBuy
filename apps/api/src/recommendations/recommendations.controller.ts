import {
  findChild,
  listBooks,
  listChildren,
  summariesByIds,
  type Database,
} from '@booknearbuy/server';
import {
  DEFAULT_HOME_AGE,
  homeFeedQuerySchema,
  popularQuerySchema,
  type BookSummary,
  type ChildShelvesResponse,
  type HomeFeedResponse,
} from '@booknearbuy/shared';
import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { hasPrivacySignal } from '../experiments/experiments.controller.js';
import { ExperimentsService } from '../experiments/experiments.service.js';
import { OptionalSessionGuard, SessionGuard, type RequestWithAccount } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { DATABASE, REDIS } from '../infrastructure/infrastructure.module.js';
import { FeedService, serverTiming, withTimeout } from './feed.service.js';
import { shelfAgeOf } from './profile-key.js';
import { agePlans, childPlans } from './shelf-plans.js';

/**
 * Recommendations, served from lists the ML service precomputed into Redis (stages R2 to R5).
 * A request only reads lists and looks up book cards; nothing is trained or scored here. If the
 * lists are not there yet, the catalogue's own popularity is used, so pages always have books.
 */
@Controller('recommendations')
export class RecommendationsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(ExperimentsService) private readonly experiments: ExperimentsService,
  ) {}

  /** Most suitable books for an age: GET /recommendations/popular?age=8 */
  @Get('popular')
  async popular(
    @Query() query: unknown,
  ): Promise<{ books: BookSummary[]; builtAt: string | null }> {
    const { age, limit } = validate(popularQuerySchema, query);
    try {
      const build = await withTimeout(this.redis.get('rec:current'));
      if (build) {
        const [ids, builtAt] = await withTimeout(
          Promise.all([
            this.redis.lrange(`rec:${build}:popular:${age}`, 0, limit - 1),
            this.redis.hget(`rec:${build}:meta`, 'built_at'),
          ]),
        );
        if (ids.length > 0) return { books: await summariesByIds(this.database.db, ids), builtAt };
      }
    } catch {
      // Redis away: the catalogue's own order below.
    }
    return { books: await listBooks(this.database.db, { age, limit }), builtAt: null };
  }

  /**
   * The home page in one request (R6). A signed-in parent sees one of their children's shelves
   * (the first child unless `child` names another); everyone else, or a parent who picks an
   * `age`, sees shelves for that age. Nothing about a visitor is stored.
   */
  @Get('home')
  @UseGuards(OptionalSessionGuard)
  async home(
    @Req() request: RequestWithAccount,
    @Query() query: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<HomeFeedResponse> {
    const { age, child: childId } = validate(homeFeedQuerySchema, query);
    const children = request.account
      ? await listChildren(this.database.db, request.account.id)
      : [];
    const child =
      age === undefined && children.length > 0
        ? childId
          ? children.find((c) => c.id === childId)
          : children[0]
        : undefined;
    // Another family's child id answers 404, exactly like one that does not exist.
    if (childId && age === undefined && !child) throw new NotFoundException('No such child');

    const shownAge = child ? shelfAgeOf(child) : (age ?? DEFAULT_HOME_AGE);
    const assign = this.experiments.assigner(hasPrivacySignal(request));
    const feed = await this.feeds.assemble(
      child
        ? childPlans(this.database.db, child, assign)
        : agePlans(this.database.db, shownAge, assign),
    );
    await this.experiments.countShown(feed.shelves);
    reply.header('Server-Timing', serverTiming(feed.timing));
    reply.header('Cache-Control', 'private, no-store');
    return {
      children: children.map((c) => ({ id: c.id, nickname: c.nickname })),
      selected: child
        ? { kind: 'child', childId: child.id, nickname: child.nickname, age: shownAge }
        : { kind: 'age', age: shownAge },
      shelves: feed.shelves,
      builtAt: feed.builtAt,
    };
  }

  /**
   * Shelves for one of the signed-in parent's children, from the declared profile only (age,
   * languages, interests, class). The first, "Picked for <name>", is R5's ranked list.
   */
  @Get('children/:id')
  @UseGuards(SessionGuard)
  async forChild(
    @Req() request: RequestWithAccount,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ChildShelvesResponse> {
    const child = request.account
      ? await findChild(this.database.db, request.account.id, validate(z.uuid(), id))
      : null;
    if (!child) throw new NotFoundException('No such child on your account');
    const assign = this.experiments.assigner(hasPrivacySignal(request));
    const feed = await this.feeds.assemble(childPlans(this.database.db, child, assign));
    await this.experiments.countShown(feed.shelves);
    reply.header('Server-Timing', serverTiming(feed.timing));
    return { shelves: feed.shelves, builtAt: feed.builtAt };
  }
}
