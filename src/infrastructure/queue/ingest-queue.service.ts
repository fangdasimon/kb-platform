import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { Queue } from 'bullmq';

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
    this.queue ??= createIngestQueue(parseRedisUrl(this.config.redisUrl));
    return this.queue;
  }
}
