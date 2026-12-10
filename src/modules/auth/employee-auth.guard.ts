import type { IncomingMessage } from 'node:http';

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { UserAccess } from '../acl/acl.types';
import { AuthService } from './auth.service';

export const UNION_ID_HEADER = 'x-union-id';

export interface AuthenticatedRequest extends IncomingMessage {
  access?: UserAccess;
}

@Injectable()
export class EmployeeAuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers[UNION_ID_HEADER];
    const unionId = Array.isArray(header) ? header[0] : header;

    if (!unionId?.trim()) {
      throw new UnauthorizedException(envelope('UNAUTHENTICATED', 'x-union-id is required'));
    }

    const access = await this.auth.resolve(unionId);
    if (!access) {
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee is not active or not found'));
    }

    request.access = access;
    return true;
  }
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}
