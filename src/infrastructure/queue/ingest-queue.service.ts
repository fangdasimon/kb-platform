import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Queue, RedisOptions } from 'bullmq';

import { currentRequestId } from '../../common/logging/request-context';
import { AppConfigService } from '../../config/app-config.service';
import { createIngestQueue, enqueueIngestJob, type IngestJobData } from './ingest-queue';
import { parseRedisUrl } from './redis-connection';

@Injectable()
export class IngestQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(IngestQueueService.name);
  private queue?: Queue<IngestJobData>;

  constructor(private readonly config: AppConfigService) {}

  async enqueueDocument(documentId: string): Promise<{ taskId: string }> {
    return enqueueIngestJob(this.getQueue(), documentId, { requestId: currentRequestId() });
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.queue) {
      return;
    }
    // A Redis outage must not turn SIGTERM into a failed shutdown.
    try {
      await this.queue.close();
    } catch (error) {
      this.logger.warn(
        `queue close failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Lazy so the API can boot without Redis (health checks, local tests). */
  private getQueue(): Queue<IngestJobData> {
    // Once the connection is established, uploads fail fast instead of hanging
    // forever when Redis goes away. Cold-start connection retries still follow
    // BullMQ's defaults; the worker keeps maxRetriesPerRequest: null.
    const connection: RedisOptions = {
      ...parseRedisUrl(this.config.redisUrl),
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    };
    this.queue ??= createIngestQueue(connection);
    return this.queue;
  }
}
