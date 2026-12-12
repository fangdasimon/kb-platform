import { Module } from '@nestjs/common';

import { MetricsModule } from '../../common/metrics/metrics.module';
import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { EmbeddingModule } from '../../infrastructure/model/embedding.module';
import { DocreaderModule } from '../../infrastructure/parser/docreader.module';
import { INGEST_JOB_PROCESSOR } from '../../infrastructure/queue/ingest-worker';
import { QueueModule } from '../../infrastructure/queue/queue.module';
import { StorageModule } from '../../infrastructure/storage/storage.module';
import { AclReindexModule } from '../admin/acl-reindex.module';
import { AdminModule } from '../admin/admin.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DocumentIngestProcessor } from './document-ingest.processor';
import { DOCUMENT_STATUS_REPOSITORY } from './document-status.repository';
import { DocumentStatusService } from './document-status.service';
import { DocumentUploadService } from './document-upload.service';
import { EMBEDDING_INDEXER_REPOSITORY } from './embedding-indexer.repository';
import { EmbeddingIndexerService } from './embedding-indexer.service';
import { IngestController } from './ingest.controller';
import { INGEST_REPOSITORY } from './ingest.repository';
import { PrismaDocumentStatusRepository } from './prisma-document-status.repository';
import { PrismaEmbeddingIndexerRepository } from './prisma-embedding-indexer.repository';
import { PrismaIngestRepository } from './prisma-ingest.repository';

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    StorageModule,
    DocreaderModule,
    EmbeddingModule,
    QueueModule,
    AclReindexModule,
    AuthModule,
    AdminModule,
    AuditModule,
    MetricsModule,
  ],
  controllers: [IngestController],
  providers: [
    DocumentUploadService,
    DocumentIngestProcessor,
    EmbeddingIndexerService,
    DocumentStatusService,
    { provide: INGEST_REPOSITORY, useClass: PrismaIngestRepository },
    { provide: EMBEDDING_INDEXER_REPOSITORY, useClass: PrismaEmbeddingIndexerRepository },
    { provide: DOCUMENT_STATUS_REPOSITORY, useClass: PrismaDocumentStatusRepository },
    { provide: INGEST_JOB_PROCESSOR, useExisting: DocumentIngestProcessor },
  ],
  exports: [
    DocumentIngestProcessor,
    EmbeddingIndexerService,
    DocumentStatusService,
    INGEST_JOB_PROCESSOR,
  ],
})
export class IngestModule {}
