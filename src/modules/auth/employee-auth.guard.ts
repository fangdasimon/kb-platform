import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { readCookie } from '../../common/http/cookie';
import { AppConfigService } from '../../config/app-config.service';
import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';

export const UNION_ID_HEADER = 'x-union-id';
export const CSRF_HEADER = 'x-csrf-token';
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface AuthenticatedRequest extends IncomingMessage {
  access?: UserAccess;
  session?: { id: string; csrfToken: string };
  /** Express resolves this from X-Forwarded-For when TRUST_PROXY matches. */
  ip?: string;
}

@Injectable()
export class EmployeeAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly sessions: AuthSessionService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const sessionId = readCookie(request.headers.cookie, this.config.sessionCookieName);
    if (sessionId) {
      return this.authenticateSession(request, sessionId);
    }

    if (!this.config.authDevMode) {
      await this.record(request, 'auth.login_failed', 'denied', null, 'SESSION_REQUIRED');
      throw new UnauthorizedException(envelope('UNAUTHENTICATED', 'session cookie is required'));
    }

    const header = request.headers[UNION_ID_HEADER];
    const unionId = Array.isArray(header) ? header[0] : header;
    if (!unionId?.trim()) {
      await this.record(request, 'auth.login_failed', 'denied', null, 'MISSING_IDENTITY');
      throw new UnauthorizedException(envelope('UNAUTHENTICATED', 'x-union-id is required'));
    }

    const access = await this.auth.resolve(unionId);
    if (!access) {
      await this.record(request, 'auth.login_failed', 'denied', null, 'UNKNOWN_OR_INACTIVE');
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee is not active or not found'));
    }

    // The dev header is a local-only channel (AUTH_DEV_MODE); it has no
    // server-side session, so no Cookie/CSRF is involved.
    request.access = access;
    return true;
  }

  private async authenticateSession(
    request: AuthenticatedRequest,
    sessionId: string,
  ): Promise<boolean> {
    const session = await this.sessions.find(sessionId);
    if (!session) {
      await this.record(request, 'auth.login_failed', 'denied', null, 'SESSION_EXPIRED');
      throw new UnauthorizedException(envelope('UNAUTHENTICATED', 'session expired'));
    }

    const access = await this.auth.resolve(session.unionId);
    if (!access) {
      await this.sessions.destroy(sessionId);
      await this.record(request, 'auth.login_failed', 'denied', null, 'UNKNOWN_OR_INACTIVE');
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee is not active or not found'));
    }

    if (WRITE_METHODS.has((request.method ?? 'GET').toUpperCase())) {
      const header = request.headers[CSRF_HEADER];
      const token = Array.isArray(header) ? header[0] : header;
      if (!tokensEqual(token, session.csrfToken)) {
        await this.record(request, 'auth.csrf', 'denied', access.employeeId, 'CSRF_INVALID');
        throw new ForbiddenException(envelope('CSRF_INVALID', 'invalid csrf token'));
      }
    }

    request.access = access;
    request.session = { id: sessionId, csrfToken: session.csrfToken };
    return true;
  }

  private async record(
    request: AuthenticatedRequest,
    action: 'auth.login_failed' | 'auth.csrf',
    result: 'allowed' | 'denied',
    actorId: string | null,
    reason: string | null,
  ): Promise<void> {
    await this.audit.record({
      actorId,
      action,
      resourceType: 'employee',
      resourceId: actorId,
      result,
      reason,
      ip: request.ip ?? request.socket?.remoteAddress ?? null,
    });
  }
}

function tokensEqual(actual: string | undefined, expected: string): boolean {
  if (typeof actual !== 'string') {
    return false;
  }
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
