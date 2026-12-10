import { Module } from '@nestjs/common';

import { AclModule } from '../acl/acl.module';
import { AuthService } from './auth.service';
import { EmployeeAuthGuard } from './employee-auth.guard';

@Module({
  imports: [AclModule],
  providers: [AuthService, EmployeeAuthGuard],
  exports: [AuthService, EmployeeAuthGuard],
})
export class AuthModule {}
