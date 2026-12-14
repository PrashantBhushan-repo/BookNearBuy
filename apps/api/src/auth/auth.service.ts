import {
  consumeEmailToken,
  createAccount,
  createEmailToken,
  createSession,
  deleteAllSessions,
  deleteSession,
  findAccountByEmail,
  findAccountById,
  hashPassword,
  markEmailVerified,
  passwordCheckForUnknownEmail,
  recordLogin,
  setPasswordHash,
  toAccount,
  verifyPassword,
  emailKey,
  type ApiEnv,
  type Database,
} from '@booknearbuy/server';
import {
  NOTIFY_QUEUE,
  SEND_EMAIL_JOB,
  TERMS_VERSION,
  type Account,
  type SendEmailJob,
  type SignupRequest,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { API_ENV, DATABASE } from '../infrastructure/infrastructure.module.js';
import * as emails from './emails.js';
import { LIMITS, RateLimiter } from './rate-limiter.js';

export class TooManyAttempts extends HttpException {
  constructor() {
    super(
      { message: 'Too many attempts. Please wait a few minutes and try again.' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export interface SignedIn {
  account: Account;
  token: string;
  expiresAt: Date;
}

/**
 * The rules for parent accounts. Three principles run through it:
 * - never reveal whether an email address has an account (same answer, same timing);
 * - every link and session token is random, single-purpose and stored only as a hash;
 * - emails are queued for the worker, never sent while the request waits.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @InjectQueue(NOTIFY_QUEUE) private readonly notify: Queue<SendEmailJob>,
  ) {}

  /** Always the same answer, whether or not the address is new. */
  /** `addressKey` is the salted key of the visitor's address (ClientAddresses), never the address. */
  async signup(input: SignupRequest, addressKey: string): Promise<void> {
    if (await this.limiter.hit(LIMITS.signupsPerIp, addressKey)) throw new TooManyAttempts();
    if (await this.limiter.hit(LIMITS.emailsPerAddress, emailKey(input.email))) return;

    const created = await createAccount(this.database.db, {
      email: input.email,
      passwordHash: await hashPassword(input.password),
      displayName: input.displayName,
      termsVersion: TERMS_VERSION,
    });
    if (created) {
      const token = await createEmailToken(this.database.db, created.id, 'verify-email');
      await this.send(
        emails.verifyEmail(created.email, created.displayName, this.link('/verify-email', token)),
      );
      return;
    }
    // The address is taken: tell its owner, not the person filling in the form.
    const existing = await findAccountByEmail(this.database.db, input.email);
    if (existing) {
      await this.send(
        emails.alreadyRegistered(
          existing.email,
          existing.displayName,
          this.link('/login'),
          this.link('/forgot-password'),
        ),
      );
    }
  }

  /** Confirms the address and signs the parent in. */
  async verifyEmail(token: string): Promise<SignedIn> {
    const accountId = await consumeEmailToken(this.database.db, token, 'verify-email');
    if (!accountId) throw new ForbiddenException('This link has expired or was already used.');
    await markEmailVerified(this.database.db, accountId);
    return this.startSession(accountId);
  }

  async resendVerification(email: string): Promise<void> {
    if (await this.limiter.hit(LIMITS.emailsPerAddress, emailKey(email))) return;
    const account = await findAccountByEmail(this.database.db, email);
    if (!account || account.emailVerifiedAt) return;
    const token = await createEmailToken(this.database.db, account.id, 'verify-email');
    await this.send(
      emails.verifyEmail(account.email, account.displayName, this.link('/verify-email', token)),
    );
  }

  async login(email: string, password: string): Promise<SignedIn> {
    const key = emailKey(email);
    if (await this.limiter.isBlocked(LIMITS.loginFailures, key)) throw new TooManyAttempts();

    const account = await findAccountByEmail(this.database.db, email);
    const ok = account
      ? await verifyPassword(account.passwordHash, password)
      : await passwordCheckForUnknownEmail(password);
    if (!account || !ok) {
      await this.limiter.hit(LIMITS.loginFailures, key);
      throw new UnauthorizedException('That email and password do not match.');
    }
    if (!account.emailVerifiedAt) {
      // The password was right, so saying this reveals nothing to a stranger.
      throw new ForbiddenException({
        message: 'Please confirm your email first. We can send the link again.',
        code: 'email-not-verified',
      });
    }
    await this.limiter.reset(LIMITS.loginFailures, key);
    await recordLogin(this.database.db, account.id);
    return this.startSession(account.id);
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) await deleteSession(this.database.db, token);
  }

  /** Always the same answer; the email goes only to the account's owner. */
  async forgotPassword(email: string): Promise<void> {
    if (await this.limiter.hit(LIMITS.emailsPerAddress, emailKey(email))) return;
    const account = await findAccountByEmail(this.database.db, email);
    if (!account) return;
    const token = await createEmailToken(this.database.db, account.id, 'reset-password');
    await this.send(
      emails.resetPassword(account.email, account.displayName, this.link('/reset-password', token)),
    );
  }

  /**
   * Sets the new password, signs out every device (someone else may have had the old one), and
   * signs this browser back in. A reset also proves the parent reads the address.
   */
  async resetPassword(token: string, password: string): Promise<SignedIn> {
    const accountId = await consumeEmailToken(this.database.db, token, 'reset-password');
    if (!accountId) throw new ForbiddenException('This link has expired or was already used.');
    await setPasswordHash(this.database.db, accountId, await hashPassword(password));
    await markEmailVerified(this.database.db, accountId);
    await deleteAllSessions(this.database.db, accountId);
    const account = await findAccountById(this.database.db, accountId);
    if (account) await this.send(emails.passwordChanged(account.email, account.displayName));
    return this.startSession(accountId);
  }

  private async startSession(accountId: string): Promise<SignedIn> {
    const account = await findAccountById(this.database.db, accountId);
    if (!account) throw new UnauthorizedException();
    const { token, expiresAt } = await createSession(this.database.db, accountId);
    return { account: toAccount(account), token, expiresAt };
  }

  private link(path: string, token?: string): string {
    const url = new URL(path, this.env.APP_URL);
    if (token) url.searchParams.set('token', token);
    return url.toString();
  }

  private async send(email: SendEmailJob): Promise<void> {
    // Emails carry one-time links, so the job is deleted as soon as it is sent.
    await this.notify.add(SEND_EMAIL_JOB, email, { removeOnComplete: true });
  }
}
