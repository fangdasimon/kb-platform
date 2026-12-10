import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { HR_PROVIDER } from './hr-provider.port';
import { MockHrProvider } from './mock/mock-hr.provider';
import { ORG_SYNC_REPOSITORY } from './org.repository';
import { OrgSyncService } from './org-sync.service';
import { ORG_SYNC_CURSOR } from './org-sync-cursor.port';
import { PrismaOrgRepository } from './prisma-org.repository';
import { RedisOrgSyncCursorStore } from './redis-org-sync-cursor.store';

@Module({
  imports: [AppConfigModule, PrismaModule],
  providers: [
    {
      provide: HR_PROVIDER,
      useFactory: (config: AppConfigService) => new MockHrProvider(config.hrMockFixturePath),
      inject: [AppConfigService],
    },
    { provide: ORG_SYNC_REPOSITORY, useClass: PrismaOrgRepository },
    { provide: ORG_SYNC_CURSOR, useClass: RedisOrgSyncCursorStore },
    OrgSyncService,
  ],
  exports: [OrgSyncService],
})
export class OrgModule {}
