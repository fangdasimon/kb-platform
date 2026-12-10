import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { UserAccess } from '../acl/acl.types';
import type { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import { type AuthenticatedRequest, EmployeeAuthGuard } from './employee-auth.guard';

const ACCESS: UserAccess = {
  employeeId: 'employee-1',
  unionId: 'union-1',
  name: 'Test User',
  status: 'active',
  departments: [],
  directDepartments: [],
  groups: [],
  clearance: 0,
};

function contextFor(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function createGuard() {
  const resolve = vi.fn((unionId: string | undefined) =>
    Promise.resolve(unionId === 'union-1' ? ACCESS : null),
  );
  const record = vi.fn().mockResolvedValue(undefined);
  return {
    guard: new EmployeeAuthGuard(
      { resolve } as unknown as AuthService,
      { record } as unknown as AuditService,
    ),
    resolve,
    record,
  };
}

describe('EmployeeAuthGuard', () => {
  it('attaches the resolved employee to the request', async () => {
    const { guard, record } = createGuard();
    const request = { headers: { 'x-union-id': 'union-1' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.access).toEqual(ACCESS);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ACCESS.employeeId,
        action: 'auth.login',
        result: 'allowed',
      }),
    );
  });

  it('rejects a request without x-union-id', async () => {
    const { guard, record } = createGuard();
    const request = { headers: {} } as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.login',
        result: 'denied',
        reason: 'MISSING_IDENTITY',
      }),
    );
  });

  it('rejects unknown or left employees', async () => {
    const { guard, record } = createGuard();
    const request = { headers: { 'x-union-id': 'left-union' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(ForbiddenException);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.login',
        result: 'denied',
        reason: 'UNKNOWN_OR_INACTIVE',
      }),
    );
  });

  it('accepts the first value when the header is repeated', async () => {
    const { guard } = createGuard();
    const request = {
      headers: { 'x-union-id': ['union-1', 'union-2'] },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });
});
