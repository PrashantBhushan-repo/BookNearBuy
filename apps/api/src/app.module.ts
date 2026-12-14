import type { ApiEnv, ObjectStorage } from '@booknearbuy/server';
import { DEFAULT_JOB_OPTIONS, queueTelemetry } from '@booknearbuy/server';
import { BullModule } from '@nestjs/bullmq';
import { Module, type DynamicModule } from '@nestjs/common';
import { ActivityModule } from './activity/activity.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { DocsModule } from './docs/docs.module.js';
import { ExperimentsModule } from './experiments/experiments.module.js';
import { HealthModule } from './health/health.module.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { PortalModule } from './portal/portal.module.js';
import { ProvidersModule } from './providers/providers.module.js';
import { RankingModule } from './ranking/ranking.module.js';
import { RedirectModule } from './redirect/redirect.module.js';
import { RecommendationsModule } from './recommendations/recommendations.module.js';
import { SearchModule } from './search/search.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv, overrides: { storage?: ObjectStorage } = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfrastructureModule.forRoot(env, overrides),
        BullModule.forRoot({
          connection: { url: env.REDIS_URL },
          defaultJobOptions: DEFAULT_JOB_OPTIONS,
          // A job continues the trace of whatever queued it (N8).
          telemetry: queueTelemetry(),
        }),
        MetricsModule,
        HealthModule,
        CatalogModule,
        SearchModule,
        DocsModule,
        AdminModule,
        AuthModule,
        ActivityModule,
        ExperimentsModule,
        RecommendationsModule,
        ProvidersModule,
        PortalModule,
        WebhooksModule,
        RankingModule,
        RedirectModule,
      ],
    };
  }
}
