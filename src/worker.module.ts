import { Module } from '@nestjs/common';

import { LoggingModule } from './common/logging/logging.module';
import { ShutdownService } from './common/shutdown.service';
import { AppConfigModule } from './config/app-config.module';
import { IngestModule } from './modules/ingest/ingest.module';
import { IngestWorkerRunner } from './modules/ingest/ingest-worker.runner';
import { OrgModule } from './modules/org/org.module';
import { OrgSyncRunner } from './modules/org/org-sync.runner';

@Module({
  imports: [AppConfigModule, LoggingModule.forRoot('worker'), IngestModule, OrgModule],
  providers: [IngestWorkerRunner, OrgSyncRunner, ShutdownService],
})
export class WorkerModule {}
