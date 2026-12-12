import { Module } from '@nestjs/common';

import { AppConfigModule } from '../../config/app-config.module';
import { AclModule } from '../acl/acl.module';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { AUTH_SESSION_STORE, RedisAuthSessionStore } from './auth-session.store';
import { EmployeeAuthGuard } from './employee-auth.guard';
import { FeishuOAuthService } from './feishu-oauth.service';
import { OAuthStateService } from './oauth-state.service';
import { OAUTH_STATE_STORE, RedisOAuthStateStore } from './oauth-state.store';

@Module({
  imports: [AppConfigModule, AclModule, AuditModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthSessionService,
    RedisAuthSessionStore,
    { provide: AUTH_SESSION_STORE, useExisting: RedisAuthSessionStore },
    RedisOAuthStateStore,
    { provide: OAUTH_STATE_STORE, useExisting: RedisOAuthStateStore },
    OAuthStateService,
    FeishuOAuthService,
    EmployeeAuthGuard,
  ],
  exports: [AppConfigModule, AuthService, AuthSessionService, EmployeeAuthGuard],
})
export class AuthModule {}
