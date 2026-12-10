import { Module } from '@nestjs/common';
import { OptionalSessionGuard, SessionGuard } from '../auth/guards.js';
import { FeedService } from './feed.service.js';
import { RecommendationsController } from './recommendations.controller.js';

@Module({
  controllers: [RecommendationsController],
  providers: [FeedService, SessionGuard, OptionalSessionGuard],
})
export class RecommendationsModule {}
