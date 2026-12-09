import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Worker } from 'bullmq';

import { AppConfigService } from '../../config/app-config.service';
import type { IngestJobData } from '../../infrastructure/queue/ingest-queue';
import {
  createIngestWorker,
  INGEST_JOB_PROCESSOR,
  type IngestJobProcessor,
} from '../../infrastructure/queue/ingest-worker';
import { parseRedisUrl } from '../../infrastructure/queue/redis-connection';

@Injectable()
export class IngestWorkerRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private worker?: Worker<IngestJobData>;

  constructor(
    private readonly config: AppConfigService,
    @Inject(INGEST_JOB_PROCESSOR) private readonly processor: IngestJobProcessor,
  ) {}

  onApplicationBootstrap(): void {
    this.worker = createIngestWorker({
      connection: parseRedisUrl(this.config.redisUrl),
      processor: this.processor,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }
}
