import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { EmbeddingModule } from '../../infrastructure/model/embedding.module';
import { RerankModule } from '../../infrastructure/model/rerank.module';
import { MmrService } from './mmr.service';
import { PrismaRetrievalRepository } from './prisma-retrieval.repository';
import { RerankService } from './rerank.service';
import { RETRIEVAL_REPOSITORY } from './retrieval.repository';
import { RetrievalService } from './retrieval.service';

@Module({
  imports: [AppConfigModule, PrismaModule, EmbeddingModule, RerankModule],
  providers: [
    RetrievalService,
    RerankService,
    MmrService,
    { provide: RETRIEVAL_REPOSITORY, useClass: PrismaRetrievalRepository },
  ],
  exports: [RetrievalService, RerankService, MmrService],
})
export class RetrievalModule {}
