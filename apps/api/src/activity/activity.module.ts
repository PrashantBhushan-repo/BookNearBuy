import { Module } from '@nestjs/common';
import { SameSiteGuard } from '../auth/guards.js';
import { RateLimiter } from '../auth/rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { ActivityController } from './activity.controller.js';

@Module({
  controllers: [ActivityController],
  providers: [RateLimiter, ClientAddresses, SameSiteGuard],
})
export class ActivityModule {}
