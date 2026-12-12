import { Module } from '@nestjs/common';

import { MetricsModule } from '../../common/metrics/metrics.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { DOCUMENT_ACL_REINDEX_REPOSITORY } from './document-acl-reindex.repository';
import { DocumentAclReindexService } from './document-acl-reindex.service';
import { PrismaDocumentAclReindexRepository } from './prisma-document-acl-reindex.repository';

/**
 * Kept free of HTTP/auth providers so the `pnpm acl:reindex` CLI can boot it
 * without starting the API or the ingest worker.
 */
@Module({
  imports: [PrismaModule, MetricsModule],
  providers: [
    DocumentAclReindexService,
    {
      provide: DOCUMENT_ACL_REINDEX_REPOSITORY,
      useClass: PrismaDocumentAclReindexRepository,
    },
  ],
  exports: [DocumentAclReindexService],
})
export class AclReindexModule {}
