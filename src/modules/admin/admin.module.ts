import { Module } from '@nestjs/common';

import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { AclModule } from '../acl/acl.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAccessService } from './admin-access.service';
import { AuditLogController } from './audit-log.controller';
import { KbAdminController } from './kb-admin.controller';
import { KB_ADMIN_REPOSITORY } from './kb-admin.repository';
import { KbAdminService } from './kb-admin.service';
import { PermissionPreviewController } from './permission-preview.controller';
import { PERMISSION_PREVIEW_REPOSITORY } from './permission-preview.repository';
import { PermissionPreviewService } from './permission-preview.service';
import { PrismaKbAdminRepository } from './prisma-kb-admin.repository';
import { PrismaPermissionPreviewRepository } from './prisma-permission-preview.repository';

@Module({
  imports: [PrismaModule, AclModule, AuthModule, AuditModule],
  controllers: [KbAdminController, PermissionPreviewController, AuditLogController],
  providers: [
    AdminAccessService,
    KbAdminService,
    PermissionPreviewService,
    { provide: KB_ADMIN_REPOSITORY, useClass: PrismaKbAdminRepository },
    { provide: PERMISSION_PREVIEW_REPOSITORY, useClass: PrismaPermissionPreviewRepository },
  ],
  exports: [AdminAccessService, KbAdminService, PermissionPreviewService],
})
export class AdminModule {}
