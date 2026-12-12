import { ALL_QUEUES } from '@booknearbuy/shared';
import { getQueueToken } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { REDIS } from '../infrastructure/infrastructure.module.js';

const QUEUE_STATES = ['waiting', 'active', 'delayed', 'failed'] as const;

/**
 * The numbers Prometheus reads from the API (R7). Everything here is about the service, never
 * about a person: request timings by route template (/books/:slug, not the book), store timings,
 * how old the recommendation lists are, and how many jobs wait or failed in each queue.
 */
@Injectable()
export class MetricsService {
  private readonly logger = new Logger(MetricsService.name);
  readonly registry = new Registry();

  readonly http = new Histogram({
    name: 'booknearbuy_http_request_duration_seconds',
    help: 'API response time, by method, route template and status code.',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [this.registry],
  });

  readonly feedStore = new Histogram({
    name: 'booknearbuy_feed_store_duration_seconds',
    help: 'Time a feed spends waiting for each store: one Redis pipeline, one PostgreSQL query.',
    labelNames: ['store'] as const,
    buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.3],
    registers: [this.registry],
  });

  readonly feedWithoutLists = new Counter({
    name: 'booknearbuy_feed_without_lists_total',
    help: 'Feeds served from the catalogue because the precomputed lists were missing or slow.',
    registers: [this.registry],
  });

  /** Families sent to a place (N7), by action and kind of destination; never by place or book. */
  readonly outbound = new Counter({
    name: 'booknearbuy_outbound_redirects_total',
    help: 'Redirects to a place, by action, destination kind and whether the click was counted.',
    labelNames: ['action', 'destination', 'counted'] as const,
    registers: [this.registry],
  });

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {
    collectDefaultMetrics({ register: this.registry, prefix: 'booknearbuy_api_' });

    const listsAge = new Gauge({
      name: 'booknearbuy_recommendation_lists_age_seconds',
      help: 'Seconds since the live recommendation lists were built; absent when there are none.',
      registers: [this.registry],
      collect: async () => {
        listsAge.reset();
        const age = await this.listsAge();
        if (age !== null) listsAge.set(age);
      },
    });

    const queueJobs = new Gauge({
      name: 'booknearbuy_queue_jobs',
      help: 'Jobs in each BullMQ queue, by state. Failed jobs stay until retried or removed.',
      labelNames: ['queue', 'state'] as const,
      registers: [this.registry],
      collect: async () => {
        queueJobs.reset();
        for (const [queue, counts] of await this.queueCounts()) {
          for (const state of QUEUE_STATES) queueJobs.set({ queue, state }, counts[state] ?? 0);
        }
      },
    });
  }

  /** Called for every response, with the route template so labels stay few. */
  observeRequest(method: string, route: string | undefined, status: number, seconds: number): void {
    this.http.observe({ method, route: route ?? 'unmatched', status: String(status) }, seconds);
  }

  private async listsAge(): Promise<number | null> {
    try {
      const build = await this.redis.get('rec:current');
      const builtAt = build ? await this.redis.hget(`rec:${build}:meta`, 'built_at') : null;
      const at = builtAt ? Date.parse(builtAt) : Number.NaN;
      return Number.isNaN(at) ? null : Math.max(0, (Date.now() - at) / 1000);
    } catch (error) {
      this.logger.warn(`Lists age unavailable: ${(error as Error).message}`);
      return null;
    }
  }

  private async queueCounts(): Promise<[string, Record<string, number>][]> {
    try {
      return await Promise.all(
        ALL_QUEUES.map(async (name) => {
          const queue = this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
          return [name, await queue.getJobCounts(...QUEUE_STATES)] as [
            string,
            Record<string, number>,
          ];
        }),
      );
    } catch (error) {
      this.logger.warn(`Queue counts unavailable: ${(error as Error).message}`);
      return [];
    }
  }
}
