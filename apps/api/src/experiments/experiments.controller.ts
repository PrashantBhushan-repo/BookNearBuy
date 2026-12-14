import { shelfClickSchema, type ExperimentResult } from '@booknearbuy/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { EditorGuard } from '../admin/editor.guard.js';
import { SameSiteGuard } from '../auth/guards.js';
import { RateLimiter } from '../auth/rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { validate } from '../common/validate.js';
import { ExperimentsService } from './experiments.service.js';

const PER_MINUTE = { bucket: 'experiment-clicks', max: 60, windowSeconds: 60 };

/** Sec-GPC: 1 is the browser's Global Privacy Control signal. */
export function hasPrivacySignal(request: FastifyRequest): boolean {
  return request.headers['sec-gpc'] === '1';
}

@Controller('experiments')
export class ExperimentsController {
  constructor(
    @Inject(ExperimentsService) private readonly experiments: ExperimentsService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ClientAddresses) private readonly addresses: ClientAddresses,
  ) {}

  /**
   * A book on a shelf in an experiment was clicked. The body is only the experiment and the
   * variant: no book, visit, cookie or account. Not counted under Global Privacy Control.
   */
  @Post('clicks')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async click(@Body() body: unknown, @Req() request: FastifyRequest): Promise<void> {
    if (hasPrivacySignal(request)) return;
    const click = validate(shelfClickSchema, body);
    if (await this.limiter.hit(PER_MINUTE, await this.addresses.keyFor(request))) return;
    await this.experiments.countClick(click);
  }
}

/** For editors signed in on the website, or the admin token (like the book review tool). */
@Controller('admin/experiments')
@UseGuards(SameSiteGuard, EditorGuard)
export class ExperimentResultsController {
  constructor(@Inject(ExperimentsService) private readonly experiments: ExperimentsService) {}

  /** Every experiment's totals and tests: GET /admin/experiments */
  @Get()
  async results(): Promise<{ experiments: ExperimentResult[] }> {
    return { experiments: await this.experiments.results() };
  }
}
