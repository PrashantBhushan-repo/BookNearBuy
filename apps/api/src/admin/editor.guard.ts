import { createHash, timingSafeEqual } from 'node:crypto';
import {
  findSessionAccount,
  touchSession,
  type ApiEnv,
  type Database,
  type Reviewer,
} from '@booknearbuy/server';
import { SESSION_COOKIE } from '@booknearbuy/shared';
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

export type RequestWithReviewer = FastifyRequest & { reviewer?: Reviewer };

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * The review tool is for editors: either a script holding ADMIN_API_TOKEN, or a signed-in
 * account an admin has marked as an editor. The guard records which one, for the audit trail.
 * Use it after SameSiteGuard: an editor's browser carries a session cookie, so the same
 * cross-site checks as every other signed-in route apply.
 */
@Injectable()
export class EditorGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    @Inject(DATABASE) private readonly database: Database,
  ) {
    this.expected = digest(env.ADMIN_API_TOKEN);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithReviewer>();
    const header = request.headers.authorization ?? '';
    if (header.startsWith('Bearer ')) {
      if (timingSafeEqual(digest(header.slice('Bearer '.length)), this.expected)) {
        request.reviewer = { kind: 'token' };
        return true;
      }
      throw new UnauthorizedException('Admin token missing or wrong');
    }

    const token = request.cookies[SESSION_COOKIE];
    const found = token ? await findSessionAccount(this.database.db, token) : null;
    if (!found) throw new UnauthorizedException('Please sign in.');
    if (!found.account.isAdmin) {
      throw new ForbiddenException('Only editors can review books.');
    }
    await touchSession(this.database.db, found.sessionId, found.lastSeenAt);
    request.reviewer = { kind: 'editor', accountId: found.account.id };
    return true;
  }
}
