import { createHash, timingSafeEqual } from 'node:crypto';
import type { ApiEnv } from '@booknearbuy/server';
import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { API_ENV } from '../infrastructure/infrastructure.module.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Admin routes need `Authorization: Bearer <ADMIN_API_TOKEN>` until real accounts arrive (F5).
 * Both sides are hashed first so the comparison takes the same time whatever the input, which
 * stops an attacker learning the token one character at a time from response times.
 */
@Injectable()
export class AdminTokenGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.expected = digest(env.ADMIN_API_TOKEN);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (token && timingSafeEqual(digest(token), this.expected)) return true;
    throw new UnauthorizedException('Admin token missing or wrong');
  }
}
