import {
  deleteAccount,
  emailKey,
  exportAccount,
  findAccountById,
  verifyPassword,
  type Database,
} from '@booknearbuy/server';
import {
  deleteAccountRequestSchema,
  NOTIFY_QUEUE,
  SEND_EMAIL_JOB,
  SESSION_COOKIE,
  type AccountExport,
  type SendEmailJob,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { FastifyReply } from 'fastify';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';
import { accountDeleted } from './emails.js';
import { SameSiteGuard, SessionGuard, type RequestWithAccount } from './guards.js';
import { LIMITS, RateLimiter } from './rate-limiter.js';
import { TooManyAttempts } from './auth.service.js';

/** The parent's rights over their data: see all of it, and delete all of it (DPDP Act ss. 11-12). */
@Controller('account')
@UseGuards(SessionGuard)
export class AccountController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @InjectQueue(NOTIFY_QUEUE) private readonly notify: Queue<SendEmailJob>,
  ) {}

  /** A JSON file with everything we keep about this parent and their children. */
  @Get('export')
  async export(
    @Req() request: RequestWithAccount,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AccountExport> {
    const data = request.account ? await exportAccount(this.database.db, request.account.id) : null;
    if (!data) throw new NotFoundException();
    reply.header('content-disposition', 'attachment; filename="booknearbuy-my-data.json"');
    reply.header('cache-control', 'no-store');
    return data;
  }

  /**
   * Deletes the account and everything under it. The password is asked again, so a borrowed,
   * already signed-in phone cannot wipe a family's account.
   */
  @Post('delete')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @Req() request: RequestWithAccount,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const { password } = validate(deleteAccountRequestSchema, body);
    const account = request.account
      ? await findAccountById(this.database.db, request.account.id)
      : null;
    if (!account) throw new NotFoundException();

    const key = emailKey(account.email);
    if (await this.limiter.isBlocked(LIMITS.loginFailures, key)) throw new TooManyAttempts();
    if (!(await verifyPassword(account.passwordHash, password))) {
      await this.limiter.hit(LIMITS.loginFailures, key);
      throw new ForbiddenException('That password is not right.');
    }

    await this.notify.add(SEND_EMAIL_JOB, accountDeleted(account.email, account.displayName), {
      removeOnComplete: true,
    });
    await deleteAccount(this.database.db, account.id);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}
