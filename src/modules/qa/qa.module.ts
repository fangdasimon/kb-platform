import { Module } from '@nestjs/common';

import { MetricsModule } from '../../common/metrics/metrics.module';
import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { ChatModule } from '../../infrastructure/model/chat.module';
import { AclModule } from '../acl/acl.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { QueryModule } from '../query/query.module';
import { RetrievalModule } from '../retrieval/retrieval.module';
import { PrismaQaRepository } from './prisma-qa.repository';
import { QA_REPOSITORY } from './qa.repository';
import { QaService } from './qa.service';
import { QA_EVENT_STORE } from './stream/qa-event.types';
import { QaStreamController } from './stream/qa-stream.controller';
import { RedisQaEventStore } from './stream/redis-qa-event.store';

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    ChatModule,
    QueryModule,
    RetrievalModule,
    AclModule,
    AuthModule,
    AuditModule,
    MetricsModule,
  ],
  controllers: [QaStreamController],
  providers: [
    QaService,
    { provide: QA_REPOSITORY, useClass: PrismaQaRepository },
    { provide: QA_EVENT_STORE, useClass: RedisQaEventStore },
  ],
  exports: [QaService],
})
export class QaModule {}
