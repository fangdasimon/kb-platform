import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module';
import { IngestModule } from './modules/ingest/ingest.module';
import { IngestWorkerRunner } from './modules/ingest/ingest-worker.runner';
import { OrgModule } from './modules/org/org.module';
import { OrgSyncRunner } from './modules/org/org-sync.runner';

@Module({
  imports: [AppConfigModule, IngestModule, OrgModule],
  providers: [IngestWorkerRunner, OrgSyncRunner],
})
export class WorkerModule {}
