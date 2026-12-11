import { Module } from '@nestjs/common';

import { LoggingModule } from './common/logging/logging.module';
import { MetricsModule } from './common/metrics/metrics.module';
import { MetricsService } from './common/metrics/metrics.service';
import { WorkerMetricsServer } from './common/metrics/worker-metrics.server';
import { ShutdownService } from './common/shutdown.service';
import { AppConfigModule } from './config/app-config.module';
import { AppConfigService } from './config/app-config.service';
import { IngestModule } from './modules/ingest/ingest.module';
import { IngestWorkerRunner } from './modules/ingest/ingest-worker.runner';
import { OrgModule } from './modules/org/org.module';
import { OrgSyncRunner } from './modules/org/org-sync.runner';
import { RetentionModule } from './modules/retention/retention.module';
import { RetentionRunner } from './modules/retention/retention.runner';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule.forRoot('worker'),
    MetricsModule,
    IngestModule,
    OrgModule,
    RetentionModule,
  ],
  providers: [
    IngestWorkerRunner,
    OrgSyncRunner,
    RetentionRunner,
    ShutdownService,
    {
      provide: WorkerMetricsServer,
      inject: [MetricsService, AppConfigService],
      useFactory: (metrics: MetricsService, config: AppConfigService): WorkerMetricsServer =>
        new WorkerMetricsServer(metrics, config.metricsPort),
    },
  ],
})
export class WorkerModule {}
