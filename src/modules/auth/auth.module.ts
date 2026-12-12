import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { AclModule } from '../acl/acl.module';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { AUTH_SESSION_STORE, RedisAuthSessionStore } from './auth-session.store';
import { EmployeeAuthGuard } from './employee-auth.guard';

@Module({
  imports: [AppConfigModule, AclModule, AuditModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthSessionService,
    RedisAuthSessionStore,
    { provide: AUTH_SESSION_STORE, useExisting: RedisAuthSessionStore },
    EmployeeAuthGuard,
  ],
  exports: [AppConfigModule, AuthService, AuthSessionService, EmployeeAuthGuard],
})
export class AuthModule {}
