import { Module } from '@nestjs/common';

import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { AUDIT_REPOSITORY } from './audit.repository';
import { AuditService } from './audit.service';
import { PrismaAuditRepository } from './prisma-audit.repository';

@Module({
  imports: [PrismaModule],
  providers: [AuditService, { provide: AUDIT_REPOSITORY, useClass: PrismaAuditRepository }],
  exports: [AuditService],
})
export class AuditModule {}
