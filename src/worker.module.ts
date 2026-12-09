import { Module } from '@nestjs/common';

import { AppConfigModule } from './config/app-config.module';
import { IngestModule } from './modules/ingest/ingest.module';
import { IngestWorkerRunner } from './modules/ingest/ingest-worker.runner';

@Module({
  imports: [AppConfigModule, IngestModule],
  providers: [IngestWorkerRunner],
})
export class WorkerModule {}
