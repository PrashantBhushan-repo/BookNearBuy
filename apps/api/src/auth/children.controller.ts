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
  type Child,
} from '@booknearbuy/shared';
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
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';
import { SameSiteGuard, SessionGuard, type RequestWithAccount } from './guards.js';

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
  constructor(@Inject(DATABASE) private readonly database: Database) {}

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
      return { child: await createChild(this.database.db, accountIdOf(request), child) };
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
