import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Worker } from 'bullmq';

import type { ErrorReporter } from '../../common/logging/error-reporter';
import { APP_LOGGER, ERROR_REPORTER } from '../../common/logging/logging.module';
import type { RequestLogger } from '../../common/logging/pino-logger';
import { MetricsService } from '../../common/metrics/metrics.service';
import { AppConfigService } from '../../config/app-config.service';
import type { IngestJobData } from '../../infrastructure/queue/ingest-queue';
import {
  createIngestWorker,
  INGEST_JOB_PROCESSOR,
  type IngestJobProcessor,
  type IngestWorkerLogger,
} from '../../infrastructure/queue/ingest-worker';
import { parseRedisUrl } from '../../infrastructure/queue/redis-connection';

@Injectable()
export class IngestWorkerRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private worker?: Worker<IngestJobData>;

  constructor(
    private readonly config: AppConfigService,
    @Inject(INGEST_JOB_PROCESSOR) private readonly processor: IngestJobProcessor,
    @Inject(APP_LOGGER) private readonly logger: RequestLogger,
    @Inject(ERROR_REPORTER) private readonly reporter: ErrorReporter,
    private readonly metrics: MetricsService,
  ) {}

  onApplicationBootstrap(): void {
    const logger: IngestWorkerLogger = {
      log: (message, fields) => this.logger.info(fields ?? {}, message),
      error: (message, fields) => this.logger.error(fields ?? {}, message),
    };

    this.worker = createIngestWorker({
      connection: parseRedisUrl(this.config.redisUrl),
      processor: this.processor,
      logger,
      onFailure: (error, context) => {
        // Counted only for terminal failures, so transient retries that later
        // succeed do not inflate the failure rate.
        this.metrics.recordIngest('failed');
        this.reporter.capture(error, {
          requestId: context.requestId,
          entryPoint: 'worker',
          tags: { job: 'ingest' },
          extra: {
            taskId: context.taskId,
            documentId: context.documentId,
            attempts: context.attempts,
          },
        });
      },
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
  }
}
