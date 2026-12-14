import { Module } from '@nestjs/common';
import { EditorGuard } from '../admin/editor.guard.js';
import { SameSiteGuard } from '../auth/guards.js';
import { RateLimiter } from '../auth/rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { ExperimentResultsController, ExperimentsController } from './experiments.controller.js';
import { ExperimentsService } from './experiments.service.js';

@Module({
  controllers: [ExperimentsController, ExperimentResultsController],
  providers: [ExperimentsService, RateLimiter, ClientAddresses, SameSiteGuard, EditorGuard],
  exports: [ExperimentsService],
})
export class ExperimentsModule {}
