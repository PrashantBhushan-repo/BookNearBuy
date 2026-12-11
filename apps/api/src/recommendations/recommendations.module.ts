import { Module } from '@nestjs/common';
import { OptionalSessionGuard, SessionGuard } from '../auth/guards.js';
import { ExperimentsModule } from '../experiments/experiments.module.js';
import { FeedService } from './feed.service.js';
import { RecommendationsController } from './recommendations.controller.js';

@Module({
  imports: [ExperimentsModule],
  controllers: [RecommendationsController],
  providers: [FeedService, SessionGuard, OptionalSessionGuard],
})
export class RecommendationsModule {}
