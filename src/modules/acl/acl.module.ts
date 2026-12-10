import { Module } from '@nestjs/common';

import { PrismaModule } from '../../infrastructure/db/prisma.module';
import { ACL_REPOSITORY } from './acl.repository';
import { AclService } from './acl.service';
import { PrismaAclRepository } from './prisma-acl.repository';

@Module({
  imports: [PrismaModule],
  providers: [AclService, { provide: ACL_REPOSITORY, useClass: PrismaAclRepository }],
  exports: [AclService],
})
export class AclModule {}
