import { Module } from '@nestjs/common';

import { MetricsModule } from '../../common/metrics/metrics.module';
import { AppConfigModule } from '../../config/app-config.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { PrismaRetentionRepository } from './prisma-retention.repository';
import { RETENTION_REPOSITORY } from './retention.repository';
import { RetentionService } from './retention.service';

@Module({
  imports: [AppConfigModule, PrismaModule, MetricsModule],
  providers: [
    RetentionService,
    { provide: RETENTION_REPOSITORY, useClass: PrismaRetentionRepository },
  ],
  exports: [RetentionService],
})
export class RetentionModule {}
