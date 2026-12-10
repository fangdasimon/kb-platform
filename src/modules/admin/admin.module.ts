import { Module } from '@nestjs/common';

import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAccessService } from './admin-access.service';
import { KbAdminController } from './kb-admin.controller';
import { KB_ADMIN_REPOSITORY } from './kb-admin.repository';
import { KbAdminService } from './kb-admin.service';
import { PrismaKbAdminRepository } from './prisma-kb-admin.repository';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [KbAdminController],
  providers: [
    AdminAccessService,
    KbAdminService,
    { provide: KB_ADMIN_REPOSITORY, useClass: PrismaKbAdminRepository },
  ],
  exports: [AdminAccessService, KbAdminService],
})
export class AdminModule {}
