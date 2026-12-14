import { DEFAULT_JOB_OPTIONS } from '@booknearbuy/server';
import { NOTIFY_QUEUE, RECOMMENDATIONS_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountController } from './account.controller.js';
import { AuthController } from './auth.controller.js';
import { ChildrenController } from './children.controller.js';
import { AuthService } from './auth.service.js';
import { SameSiteGuard, SessionGuard } from './guards.js';
import { RateLimiter } from './rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: NOTIFY_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: RECOMMENDATIONS_QUEUE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
    ),
  ],
  controllers: [AuthController, ChildrenController, AccountController],
  providers: [AuthService, RateLimiter, ClientAddresses, SameSiteGuard, SessionGuard],
  exports: [SessionGuard],
})
export class AuthModule {}
