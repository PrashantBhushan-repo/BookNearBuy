import { ClaimError, decideClaim, listClaims, type Database } from '@booknearbuy/server';
import {
  CLAIM_STATUSES,
  claimDecisionSchema,
  type AdminClaim,
  type Claim,
} from '@booknearbuy/shared';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { SameSiteGuard } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';
import { EditorGuard, type RequestWithReviewer } from './editor.guard.js';

const claimListQuerySchema = z.object({ status: z.enum(CLAIM_STATUSES).default('pending') });

/**
 * Requests to manage a place (N2). An editor checks that the person really runs it (a call to
 * the number on the shop's board, say) before approving: only then can they change its offers.
 */
@Controller('admin/claims')
@UseGuards(SameSiteGuard, EditorGuard)
export class ClaimsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  @Get()
  async list(@Query() query: unknown): Promise<{ claims: AdminClaim[] }> {
    const { status } = validate(claimListQuerySchema, query);
    return { claims: await listClaims(this.database.db, status) };
  }

  @Post(':id')
  async decide(
    @Req() request: RequestWithReviewer,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<Claim> {
    const id = validate(z.uuid(), rawId);
    const decision = validate(claimDecisionSchema, body);
    const editorId = request.reviewer?.kind === 'editor' ? request.reviewer.accountId : null;
    try {
      return await decideClaim(this.database.db, id, decision, editorId);
    } catch (error) {
      if (error instanceof ClaimError) {
        if (error.code === 'not-found') throw new NotFoundException(error.message);
        if (error.code === 'conflict') throw new ConflictException(error.message);
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
