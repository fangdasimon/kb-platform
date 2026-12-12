import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';

import { readCookie } from '../../common/http/cookie';
import { AppConfigService } from '../../config/app-config.service';
import type { UserAccess } from '../acl/acl.types';
import { KNOWLEDGE_ADMIN_GROUP, PLATFORM_ADMIN_GROUP } from '../acl/admin-groups';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { type AuthenticatedRequest, EmployeeAuthGuard } from './employee-auth.guard';

export interface AuthMeDto {
  employeeId: string;
  name: string;
  roles: { platformAdmin: boolean; knowledgeAdmin: boolean };
  directDepartments: Array<{ id: string; name: string; path: string }>;
  csrfToken: string | null;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: AuthSessionService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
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
        ip: request.socket?.remoteAddress ?? null,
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
      ip: request.socket?.remoteAddress ?? null,
    });
    return this.toMe(access, session.csrfToken);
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
      ip: request.socket?.remoteAddress ?? null,
    });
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
