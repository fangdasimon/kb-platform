import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { Queue, RedisOptions } from 'bullmq';

import { AppConfigService } from '../../config/app-config.service';
import { createIngestQueue, enqueueIngestJob, type IngestJobData } from './ingest-queue';
import { parseRedisUrl } from './redis-connection';

@Injectable()
export class IngestQueueService implements OnModuleDestroy {
  private queue?: Queue<IngestJobData>;

  constructor(private readonly config: AppConfigService) {}

  async enqueueDocument(documentId: string): Promise<{ taskId: string }> {
    return enqueueIngestJob(this.getQueue(), documentId);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }

  /** Lazy so the API can boot without Redis (health checks, local tests). */
  private getQueue(): Queue<IngestJobData> {
    // Uploads fail fast when Redis is unavailable instead of hanging forever;
    // the worker keeps BullMQ's default (maxRetriesPerRequest: null).
    const connection: RedisOptions = {
      ...parseRedisUrl(this.config.redisUrl),
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    };
    this.queue ??= createIngestQueue(connection);
    return this.queue;
  }
}
