import { Module } from '@nestjs/common';

import { MetricsModule } from '../../common/metrics/metrics.module';
import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { AclModule } from '../acl/acl.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAccessService } from './admin-access.service';
import { AuditLogController } from './audit-log.controller';
import { DocumentAclController } from './document-acl.controller';
import { DOCUMENT_ACL_REPOSITORY } from './document-acl.repository';
import { DocumentAclService } from './document-acl.service';
import { KbAdminController } from './kb-admin.controller';
import { KB_ADMIN_REPOSITORY } from './kb-admin.repository';
import { KbAdminService } from './kb-admin.service';
import { PermissionPreviewController } from './permission-preview.controller';
import { PERMISSION_PREVIEW_REPOSITORY } from './permission-preview.repository';
import { PermissionPreviewService } from './permission-preview.service';
import { PrismaDocumentAclRepository } from './prisma-document-acl.repository';
import { PrismaKbAdminRepository } from './prisma-kb-admin.repository';
import { PrismaPermissionPreviewRepository } from './prisma-permission-preview.repository';

@Module({
  imports: [PrismaModule, AclModule, AuthModule, AuditModule, MetricsModule],
  controllers: [
    KbAdminController,
    PermissionPreviewController,
    AuditLogController,
    DocumentAclController,
  ],
  providers: [
    AdminAccessService,
    KbAdminService,
    PermissionPreviewService,
    DocumentAclService,
    { provide: KB_ADMIN_REPOSITORY, useClass: PrismaKbAdminRepository },
    { provide: PERMISSION_PREVIEW_REPOSITORY, useClass: PrismaPermissionPreviewRepository },
    { provide: DOCUMENT_ACL_REPOSITORY, useClass: PrismaDocumentAclRepository },
  ],
  exports: [AdminAccessService, KbAdminService, PermissionPreviewService, DocumentAclService],
})
export class AdminModule {}
