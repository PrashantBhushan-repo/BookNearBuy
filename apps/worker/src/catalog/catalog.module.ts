import {
  CATALOG_JOB_OPTIONS,
  WEBHOOK_JOB_OPTIONS,
  createDatabase,
  createS3Storage,
  type Database,
  type WorkerEnv,
} from '@booknearbuy/server';
import { CATALOG_QUEUE, COVERS_QUEUE, WEBHOOKS_QUEUE } from '@booknearbuy/shared';
import { BullModule } from '@nestjs/bullmq';
import { Inject, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { CatalogImporter } from './catalog.importer.js';
import { CatalogProcessor, CoversProcessor } from './catalog.processors.js';
import { StockImporter } from '../offers/stock.importer.js';
import { WebhookImporter } from '../offers/webhook.importer.js';
import { WebhookProcessor } from '../offers/webhook.processor.js';
import { PlacesImporter } from './places.importer.js';
import { COVERS_CLIENT, DATABASE, OPEN_LIBRARY_CLIENT, STORAGE } from './catalog.tokens.js';
import { OpenLibraryClient } from './open-library.client.js';

@Module({})
export class CatalogModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  static forRoot(env: WorkerEnv): DynamicModule {
    const openLibrary = {
      baseUrl: env.OPEN_LIBRARY_URL,
      coversUrl: env.OPEN_LIBRARY_COVERS_URL,
      userAgent: env.CATALOG_USER_AGENT,
      minIntervalMs: env.OPEN_LIBRARY_MIN_INTERVAL_MS,
    };
    return {
      module: CatalogModule,
      imports: [
        BullModule.registerQueue(
          { name: CATALOG_QUEUE, defaultJobOptions: CATALOG_JOB_OPTIONS },
          { name: COVERS_QUEUE, defaultJobOptions: CATALOG_JOB_OPTIONS },
          // Partner messages (N4) live here too: they share the database and the ISBN lookups.
          { name: WEBHOOKS_QUEUE, defaultJobOptions: WEBHOOK_JOB_OPTIONS },
        ),
      ],
      providers: [
        { provide: DATABASE, useFactory: () => createDatabase(env.DATABASE_URL) },
        { provide: STORAGE, useFactory: () => createS3Storage(env) },
        { provide: OPEN_LIBRARY_CLIENT, useFactory: () => new OpenLibraryClient(openLibrary) },
        { provide: COVERS_CLIENT, useFactory: () => new OpenLibraryClient(openLibrary) },
        CatalogImporter,
        PlacesImporter,
        StockImporter,
        WebhookImporter,
        WebhookProcessor,
        CatalogProcessor,
        CoversProcessor,
      ],
      exports: [CatalogImporter],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.database.close();
  }
}
