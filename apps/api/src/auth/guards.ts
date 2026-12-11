import {
  findSessionAccount,
  touchSession,
  toAccount,
  type ApiEnv,
  type Database,
} from '@booknearbuy/server';
import { SESSION_COOKIE, type Account } from '@booknearbuy/shared';
import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { API_ENV, DATABASE } from '../infrastructure/infrastructure.module.js';

export type RequestWithAccount = FastifyRequest & { account?: Account };

/**
 * Refuses requests that a browser sent from another website. Our own pages send an Origin
 * header equal to APP_URL; a form on evil.example would send its own origin. Requests without
 * an Origin (curl, tests, server-to-server) are allowed: they carry no stolen browser cookie.
 * Together with SameSite=Lax cookies this blocks cross-site request forgery.
 */
@Injectable()
export class SameSiteGuard implements CanActivate {
  private readonly trusted: Set<string>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.trusted = new Set([env.APP_URL, ...env.TRUSTED_ORIGINS].map((url) => new URL(url).origin));
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const origin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    if ((origin && !this.trusted.has(origin)) || fetchSite === 'cross-site') {
      throw new ForbiddenException('Requests must come from the BookNearBuy website.');
    }
    return true;
  }
}

/** Lets a request through only with a valid session cookie, and attaches the account. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAccount>();
    const token = request.cookies[SESSION_COOKIE];
    const found = token ? await findSessionAccount(this.database.db, token) : null;
    if (!found) throw new UnauthorizedException('Please sign in.');
    await touchSession(this.database.db, found.sessionId, found.lastSeenAt);
    request.account = toAccount(found.account);
    return true;
  }
}

/**
 * Lets every request through, attaching the account when a valid session cookie is present.
 * For pages that are better signed in but work for everyone, like the home feed.
 */
@Injectable()
export class OptionalSessionGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAccount>();
    const token = request.cookies[SESSION_COOKIE];
    const found = token ? await findSessionAccount(this.database.db, token) : null;
    if (found) {
      await touchSession(this.database.db, found.sessionId, found.lastSeenAt);
      request.account = toAccount(found.account);
    }
    return true;
  }
}
