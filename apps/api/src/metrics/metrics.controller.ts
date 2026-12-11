import { createHash, timingSafeEqual } from 'node:crypto';
import type { ApiEnv } from '@booknearbuy/server';
import { Controller, Get, Header, Inject, Req, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { API_ENV } from '../infrastructure/infrastructure.module.js';
import { MetricsService } from './metrics.service.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** True when no token is configured, or the request carries it as a bearer token. */
export function metricsAllowed(authorization: string | undefined, token: string): boolean {
  if (token === '') return true;
  const given = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  return timingSafeEqual(digest(given), digest(token));
}

@Controller('metrics')
export class MetricsController {
  constructor(
    @Inject(MetricsService) private readonly metrics: MetricsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Prometheus text format: GET /api/v1/metrics */
  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async scrape(@Req() request: FastifyRequest): Promise<string> {
    if (!metricsAllowed(request.headers.authorization, this.env.METRICS_TOKEN)) {
      throw new UnauthorizedException('Metrics token missing or wrong');
    }
    return this.metrics.registry.metrics();
  }
}
