import {
  createChild,
  deleteChild,
  findChild,
  listChildren,
  TooManyChildren,
  updateChild,
  type Database,
} from '@booknearbuy/server';
import {
  childInputSchema,
  createChildRequestSchema,
  MAX_CHILDREN,
  REBUILD_FEEDS_JOB,
  RECOMMENDATIONS_QUEUE,
  type Child,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';
import { SameSiteGuard, SessionGuard, type RequestWithAccount } from './guards.js';

/** A new or changed profile gets its "Picked for" list from a rebuild this soon after saving. */
const REBUILD_AFTER_CHILD_MS = 10_000;

const accountIdOf = (request: RequestWithAccount): string => {
  if (!request.account) throw new NotFoundException();
  return request.account.id;
};

/**
 * A parent's children. Every query is scoped to the signed-in account, so another family's
 * child id answers 404, exactly like an id that does not exist.
 */
@Controller('children')
@UseGuards(SessionGuard)
export class ChildrenController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @InjectQueue(RECOMMENDATIONS_QUEUE) private readonly recommendationsQueue: Queue,
  ) {}

  /** One rebuild for any number of saves in the next few seconds, from any family. */
  private async rebuildSoon(): Promise<void> {
    await this.recommendationsQueue.add(
      REBUILD_FEEDS_JOB,
      {},
      {
        delay: REBUILD_AFTER_CHILD_MS,
        deduplication: { id: 'after-child', ttl: REBUILD_AFTER_CHILD_MS },
      },
    );
  }

  @Get()
  async list(@Req() request: RequestWithAccount): Promise<{ children: Child[] }> {
    return { children: await listChildren(this.database.db, accountIdOf(request)) };
  }

  @Get(':id')
  async one(
    @Req() request: RequestWithAccount,
    @Param('id') id: string,
  ): Promise<{ child: Child }> {
    const child = await findChild(this.database.db, accountIdOf(request), validate(z.uuid(), id));
    if (!child) throw new NotFoundException('No such child on your account');
    return { child };
  }

  /** The consent box is part of the request: no consent, no profile. */
  @Post()
  @UseGuards(SameSiteGuard)
  async create(
    @Req() request: RequestWithAccount,
    @Body() body: unknown,
  ): Promise<{ child: Child }> {
    const { child } = validate(createChildRequestSchema, body);
    try {
      const created = await createChild(this.database.db, accountIdOf(request), child);
      await this.rebuildSoon();
      return { child: created };
    } catch (error) {
      if (error instanceof TooManyChildren) {
        throw new ConflictException(`An account can have up to ${MAX_CHILDREN} children.`);
      }
      throw error;
    }
  }

  @Put(':id')
  @UseGuards(SameSiteGuard)
  async update(
    @Req() request: RequestWithAccount,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ child: Child }> {
    const child = await updateChild(
      this.database.db,
      accountIdOf(request),
      validate(z.uuid(), id),
      validate(childInputSchema, body),
    );
    if (!child) throw new NotFoundException('No such child on your account');
    await this.rebuildSoon();
    return { child };
  }

  @Delete(':id')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() request: RequestWithAccount, @Param('id') id: string): Promise<void> {
    const deleted = await deleteChild(
      this.database.db,
      accountIdOf(request),
      validate(z.uuid(), id),
    );
    if (!deleted) throw new NotFoundException('No such child on your account');
  }
}
