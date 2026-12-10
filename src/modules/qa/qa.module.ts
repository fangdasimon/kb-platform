import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { ChatModule } from '../../infrastructure/model/chat.module';
import { QueryModule } from '../query/query.module';
import { RetrievalModule } from '../retrieval/retrieval.module';
import { PrismaQaRepository } from './prisma-qa.repository';
import { QA_REPOSITORY } from './qa.repository';
import { QaService } from './qa.service';

@Module({
  imports: [AppConfigModule, PrismaModule, ChatModule, QueryModule, RetrievalModule],
  providers: [QaService, { provide: QA_REPOSITORY, useClass: PrismaQaRepository }],
  exports: [QaService],
})
export class QaModule {}
