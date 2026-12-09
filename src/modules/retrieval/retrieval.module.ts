import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { EmbeddingModule } from '../../infrastructure/model/embedding.module';
import { PrismaRetrievalRepository } from './prisma-retrieval.repository';
import { RETRIEVAL_REPOSITORY } from './retrieval.repository';
import { RetrievalService } from './retrieval.service';

@Module({
  imports: [AppConfigModule, PrismaModule, EmbeddingModule],
  providers: [
    RetrievalService,
    { provide: RETRIEVAL_REPOSITORY, useClass: PrismaRetrievalRepository },
  ],
  exports: [RetrievalService],
})
export class RetrievalModule {}
