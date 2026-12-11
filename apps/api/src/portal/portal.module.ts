import { CATALOG_JOB_OPTIONS } from '@booknearbuy/server';
import { CATALOG_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { SameSiteGuard, SessionGuard } from '../auth/guards.js';
import { PortalController } from './portal.controller.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: CATALOG_QUEUE, defaultJobOptions: CATALOG_JOB_OPTIONS }),
  ],
  controllers: [PortalController],
  providers: [SameSiteGuard, SessionGuard],
})
export class PortalModule {}
