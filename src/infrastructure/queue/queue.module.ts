import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { IngestQueueService } from './ingest-queue.service';

@Module({
  imports: [AppConfigModule],
  providers: [IngestQueueService],
  exports: [IngestQueueService],
})
export class QueueModule {}
