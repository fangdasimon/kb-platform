import type { IncomingMessage } from 'node:http';

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';

export const UNION_ID_HEADER = 'x-union-id';

export interface AuthenticatedRequest extends IncomingMessage {
  access?: UserAccess;
}

@Injectable()
export class EmployeeAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers[UNION_ID_HEADER];
    const unionId = Array.isArray(header) ? header[0] : header;

    if (!unionId?.trim()) {
      await this.recordLogin(request, 'denied', null, 'MISSING_IDENTITY');
      throw new UnauthorizedException(envelope('UNAUTHENTICATED', 'x-union-id is required'));
    }

    const access = await this.auth.resolve(unionId);
    if (!access) {
      await this.recordLogin(request, 'denied', null, 'UNKNOWN_OR_INACTIVE');
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee is not active or not found'));
    }

    request.access = access;
    await this.recordLogin(request, 'allowed', access.employeeId, null);
    return true;
  }

  private async recordLogin(
    request: AuthenticatedRequest,
    result: 'allowed' | 'denied',
    actorId: string | null,
    reason: string | null,
  ): Promise<void> {
    await this.audit.record({
      actorId,
      action: 'auth.login',
      resourceType: 'employee',
      resourceId: actorId,
      result,
      reason,
      ip: request.socket?.remoteAddress ?? null,
    });
  }
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
