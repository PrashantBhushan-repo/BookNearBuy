import {
  applyReview,
  getReviewItem,
  listForReview,
  reviewHistory,
  setEditor,
  type Database,
} from '@booknearbuy/server';
import {
  REBUILD_FEEDS_JOB,
  RECOMMENDATIONS_QUEUE,
  reviewActionSchema,
  reviewListQuerySchema,
  setEditorRequestSchema,
  type ReviewListResponse,
  type ReviewResult,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  Controller,
  Get,
  Inject,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { SameSiteGuard } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';
import { AdminTokenGuard } from './admin-token.guard.js';
import { EditorGuard, type RequestWithReviewer } from './editor.guard.js';

/** Several reviews in a short while lead to one rebuild of the recommendation lists. */
const REBUILD_AFTER_REVIEW_MS = 30_000;

/**
 * The book review tool. Editors check the books our rules let in, set reading ages by hand and
 * hide books that are not right for children. Hidden books leave every public list at once;
 * the precomputed recommendation lists are rebuilt shortly after, so new ages show there too.
 */
@Controller('admin/review')
@UseGuards(SameSiteGuard, EditorGuard)
export class ReviewController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @InjectQueue(RECOMMENDATIONS_QUEUE) private readonly recommendationsQueue: Queue,
  ) {}

  @Get('books')
  list(@Query() query: unknown): Promise<ReviewListResponse> {
    return listForReview(this.database.db, validate(reviewListQuerySchema, query));
  }

  @Get('books/:id')
  async book(@Param('id') id: string): Promise<ReviewResult> {
    return this.result(validate(z.uuid(), id));
  }

  @Post('books/:id')
  async review(
    @Req() request: RequestWithReviewer,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ReviewResult> {
    const workId = validate(z.uuid(), id);
    const action = validate(reviewActionSchema, body);
    if (!request.reviewer) throw new InternalServerErrorException('No reviewer on the request');
    if (!(await applyReview(this.database.db, workId, action, request.reviewer))) {
      throw new NotFoundException('No book with this id');
    }
    await this.recommendationsQueue.add(
      REBUILD_FEEDS_JOB,
      {},
      {
        delay: REBUILD_AFTER_REVIEW_MS,
        // While this job waits, more reviews add nothing: it will see all of them.
        deduplication: { id: 'after-review', ttl: REBUILD_AFTER_REVIEW_MS },
      },
    );
    return this.result(workId);
  }

  private async result(workId: string): Promise<ReviewResult> {
    const item = await getReviewItem(this.database.db, workId);
    if (!item) throw new NotFoundException('No book with this id');
    return { item, history: await reviewHistory(this.database.db, workId) };
  }
}

/** Who may review books. Only the admin token can grant or take back the editor role. */
@Controller('admin/editors')
@UseGuards(AdminTokenGuard)
export class EditorsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  @Put()
  async set(@Body() body: unknown): Promise<{ email: string; isAdmin: boolean }> {
    const { email, isAdmin } = validate(setEditorRequestSchema, body);
    if (!(await setEditor(this.database.db, email, isAdmin))) {
      throw new NotFoundException('No account with this email');
    }
    return { email, isAdmin };
  }
}
