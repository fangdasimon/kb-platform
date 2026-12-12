import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';

import { readCookie, serializeClearedCookie, serializeCookie } from '../../common/http/cookie';
import { AppConfigService } from '../../config/app-config.service';
import type { UserAccess } from '../acl/acl.types';
import { KNOWLEDGE_ADMIN_GROUP, PLATFORM_ADMIN_GROUP } from '../acl/admin-groups';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { type AuthenticatedRequest, EmployeeAuthGuard } from './employee-auth.guard';
import { FeishuOAuthError, FeishuOAuthService } from './feishu-oauth.service';
import { OAuthStateService } from './oauth-state.service';

const OAUTH_STATE_COOKIE = 'kb_oauth_state';

export interface AuthMeDto {
  employeeId: string;
  name: string;
  roles: { platformAdmin: boolean; knowledgeAdmin: boolean };
  directDepartments: Array<{ id: string; name: string; path: string }>;
  csrfToken: string | null;
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly sessions: AuthSessionService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly oauth: FeishuOAuthService,
    private readonly oauthState: OAuthStateService,
  ) {}

  @Post('dev-login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async devLogin(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthMeDto> {
    if (!this.config.authDevMode) {
      throw new NotFoundException(envelope('NOT_FOUND', 'not found'));
    }

    const unionId = parseUnionId(body);
    const access = await this.auth.resolve(unionId);
    if (!access) {
      await this.audit.record({
        actorId: null,
        action: 'auth.login_failed',
        resourceType: 'employee',
        resourceId: null,
        result: 'denied',
        reason: 'UNKNOWN_OR_INACTIVE',
        ip: request.ip ?? request.socket?.remoteAddress ?? null,
      });
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee is not active or not found'));
    }

    const previous = readCookie(request.headers.cookie, this.config.sessionCookieName);
    if (previous) {
      await this.sessions.destroy(previous);
    }
    const session = await this.sessions.create(access);
    response.setHeader('Set-Cookie', this.sessions.cookie(session.id));
    await this.audit.record({
      actorId: access.employeeId,
      action: 'auth.login',
      resourceType: 'employee',
      resourceId: access.employeeId,
      result: 'allowed',
      ip: request.ip ?? request.socket?.remoteAddress ?? null,
    });
    return this.toMe(access, session.csrfToken);
  }

  @Get('feishu/start')
  async feishuStart(@Res() response: Response): Promise<void> {
    if (!this.config.feishuOAuthEnabled) {
      throw new NotFoundException(envelope('NOT_FOUND', 'not found'));
    }
    const state = await this.oauthState.issue();
    this.setStateCookie(response, state);
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(302, this.oauth.authorizeUrl(state));
  }

  @Get('feishu/callback')
  async feishuCallback(
    @Query('code') codeValue: string | string[] | undefined,
    @Query('state') stateValue: string | string[] | undefined,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!this.config.feishuOAuthEnabled) {
      throw new NotFoundException(envelope('NOT_FOUND', 'not found'));
    }
    response.setHeader('Cache-Control', 'no-store');
    const code = firstValue(codeValue);
    const state = firstValue(stateValue);
    const cookieState = readCookie(request.headers.cookie, OAUTH_STATE_COOKIE);

    if (!code || !state || !cookieState || cookieState !== state) {
      await this.failOAuth(request, response, 'OAUTH_STATE_INVALID');
      return;
    }
    let stateValid: boolean;
    try {
      stateValid = await this.oauthState.consume(state);
    } catch (error) {
      this.logger.warn({
        event: 'feishu_oauth_state_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      await this.failOAuth(request, response, 'OAUTH_STATE_INVALID');
      return;
    }
    if (!stateValid) {
      await this.failOAuth(request, response, 'OAUTH_STATE_INVALID');
      return;
    }

    try {
      const { unionId } = await this.oauth.exchange(code);
      const access = await this.auth.resolve(unionId);
      if (!access) {
        await this.failOAuth(request, response, 'UNKNOWN_OR_INACTIVE');
        return;
      }

      const previous = readCookie(request.headers.cookie, this.config.sessionCookieName);
      if (previous) {
        await this.sessions.destroy(previous);
      }
      const session = await this.sessions.create(access);
      response.setHeader('Set-Cookie', [
        this.sessions.cookie(session.id),
        serializeClearedCookie(OAUTH_STATE_COOKIE, {
          secure: this.config.sessionCookieSecure,
          path: '/auth/feishu',
        }),
      ]);
      await this.audit.record({
        actorId: access.employeeId,
        action: 'auth.login',
        resourceType: 'employee',
        resourceId: access.employeeId,
        result: 'allowed',
        ip: request.ip ?? request.socket?.remoteAddress ?? null,
      });
      response.redirect(302, '/ui/');
    } catch (error) {
      const reason = error instanceof FeishuOAuthError ? error.code : 'OAUTH_FAILED';
      this.logger.warn({
        event: 'feishu_oauth_failed',
        reason,
        error: error instanceof Error ? error.message : String(error),
      });
      await this.failOAuth(request, response, reason);
    }
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(EmployeeAuthGuard)
  me(@Req() request: AuthenticatedRequest): AuthMeDto {
    return this.toMe(request.access!, request.session?.csrfToken ?? null);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(EmployeeAuthGuard)
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    if (request.session) {
      await this.sessions.destroy(request.session.id);
    }
    response.setHeader('Set-Cookie', this.sessions.clearedCookie());
    await this.audit.record({
      actorId: request.access?.employeeId ?? null,
      action: 'auth.logout',
      resourceType: 'employee',
      resourceId: request.access?.employeeId ?? null,
      result: 'allowed',
      ip: request.ip ?? request.socket?.remoteAddress ?? null,
    });
  }

  private setStateCookie(response: Response, state: string): void {
    response.setHeader(
      'Set-Cookie',
      serializeCookie(OAUTH_STATE_COOKIE, state, {
        maxAgeSeconds: this.config.feishuOAuthStateTtlSeconds,
        secure: this.config.sessionCookieSecure,
        path: '/auth/feishu',
      }),
    );
  }

  private async failOAuth(
    request: AuthenticatedRequest,
    response: Response,
    reason: string,
  ): Promise<void> {
    await this.audit.record({
      actorId: null,
      action: 'auth.login_failed',
      resourceType: 'employee',
      resourceId: null,
      result: 'denied',
      reason,
      ip: request.ip ?? request.socket?.remoteAddress ?? null,
    });
    response.setHeader(
      'Set-Cookie',
      serializeClearedCookie(OAUTH_STATE_COOKIE, {
        secure: this.config.sessionCookieSecure,
        path: '/auth/feishu',
      }),
    );
    response.redirect(302, '/ui/login?error=oauth');
  }

  private toMe(access: UserAccess, csrfToken: string | null): AuthMeDto {
    const hasGroup = (name: string): boolean =>
      access.groups.some((group) => group.type === 'group' && group.name === name);
    return {
      employeeId: access.employeeId,
      name: access.name,
      roles: {
        platformAdmin: hasGroup(PLATFORM_ADMIN_GROUP),
        knowledgeAdmin: hasGroup(KNOWLEDGE_ADMIN_GROUP),
      },
      directDepartments: access.directDepartments.map((department) => ({
        id: department.id,
        name: department.name,
        path: department.path,
      })),
      csrfToken,
    };
  }
}

function firstValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() || undefined;
}

function parseUnionId(body: unknown): string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(envelope('INVALID_BODY', 'request body must be an object'));
  }
  const unionId = (body as Record<string, unknown>).unionId;
  if (typeof unionId !== 'string' || unionId.trim().length === 0) {
    throw new BadRequestException(envelope('INVALID_BODY', 'unionId must be a non-empty string'));
  }
  return unionId.trim();
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
