import { Module } from '@nestjs/common';

import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { DocreaderModule } from '../../infrastructure/parser/docreader.module';
import { StorageModule } from '../../infrastructure/storage/storage.module';
import { INGEST_REPOSITORY } from './ingest.repository';
import { IngestService } from './ingest.service';
import { PrismaIngestRepository } from './prisma-ingest.repository';

@Module({
  imports: [PrismaModule, StorageModule, DocreaderModule],
  providers: [IngestService, { provide: INGEST_REPOSITORY, useClass: PrismaIngestRepository }],
  exports: [IngestService],
})
export class IngestModule {}
