import {
  SyncError,
  createSync,
  getSync,
  listSyncs,
  makeSyncDue,
  setSyncEnabled,
  type Database,
} from '@booknearbuy/server';
import { syncCreateSchema, syncPatchSchema, syncSchema, type Sync } from '@booknearbuy/shared';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { SameSiteGuard } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';
import { EditorGuard } from './editor.guard.js';

/**
 * Partner feeds the worker pulls on a schedule (N5). Editors only: the worker fetches whatever
 * address is saved here, so it must not be open to anyone with an account.
 */
@Controller('admin/syncs')
@UseGuards(SameSiteGuard, EditorGuard)
export class SyncsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  @Get()
  async list(): Promise<{ syncs: Sync[] }> {
    return { syncs: await listSyncs(this.database.db) };
  }

  @Post()
  async create(@Body() body: unknown): Promise<Sync> {
    try {
      // Parsing drops what editors need not see (the feed's ETag).
      return syncSchema.parse(await createSync(this.database.db, validate(syncCreateSchema, body)));
    } catch (error) {
      if (error instanceof SyncError) {
        if (error.code === 'not-found') throw new NotFoundException(error.message);
        throw new ConflictException(error.message);
      }
      throw error;
    }
  }

  @Patch(':id')
  async change(@Param('id') rawId: string, @Body() body: unknown): Promise<Sync> {
    const id = validate(z.uuid(), rawId);
    const { enabled } = validate(syncPatchSchema, body);
    if (!(await setSyncEnabled(this.database.db, id, enabled))) {
      throw new NotFoundException('No such sync');
    }
    return this.one(id);
  }

  /** Due at once: the worker's once-a-minute check runs it. */
  @Post(':id/run')
  @HttpCode(HttpStatus.ACCEPTED)
  async runNow(@Param('id') rawId: string): Promise<Sync> {
    const id = validate(z.uuid(), rawId);
    if (!(await makeSyncDue(this.database.db, id))) {
      throw new NotFoundException('No such sync, or it is paused');
    }
    return this.one(id);
  }

  private async one(id: string): Promise<Sync> {
    const found = await getSync(this.database.db, id);
    if (!found) throw new NotFoundException('No such sync');
    return syncSchema.parse(found);
  }
}
