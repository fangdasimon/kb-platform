import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { EmbeddingModule } from '../../infrastructure/model/embedding.module';
import { DocreaderModule } from '../../infrastructure/parser/docreader.module';
import { StorageModule } from '../../infrastructure/storage/storage.module';
import { DOCUMENT_STATUS_REPOSITORY } from './document-status.repository';
import { DocumentStatusService } from './document-status.service';
import { EMBEDDING_INDEXER_REPOSITORY } from './embedding-indexer.repository';
import { EmbeddingIndexerService } from './embedding-indexer.service';
import { INGEST_REPOSITORY } from './ingest.repository';
import { IngestService } from './ingest.service';
import { PrismaDocumentStatusRepository } from './prisma-document-status.repository';
import { PrismaEmbeddingIndexerRepository } from './prisma-embedding-indexer.repository';
import { PrismaIngestRepository } from './prisma-ingest.repository';

@Module({
  imports: [AppConfigModule, PrismaModule, StorageModule, DocreaderModule, EmbeddingModule],
  providers: [
    IngestService,
    EmbeddingIndexerService,
    DocumentStatusService,
    { provide: INGEST_REPOSITORY, useClass: PrismaIngestRepository },
    { provide: EMBEDDING_INDEXER_REPOSITORY, useClass: PrismaEmbeddingIndexerRepository },
    { provide: DOCUMENT_STATUS_REPOSITORY, useClass: PrismaDocumentStatusRepository },
  ],
  exports: [IngestService, EmbeddingIndexerService, DocumentStatusService],
})
export class IngestModule {}
