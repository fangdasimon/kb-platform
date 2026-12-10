import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { UserAccess } from '../acl/acl.types';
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
  return {
    guard: new EmployeeAuthGuard({ resolve } as unknown as AuthService),
    resolve,
  };
}

describe('EmployeeAuthGuard', () => {
  it('attaches the resolved employee to the request', async () => {
    const { guard } = createGuard();
    const request = { headers: { 'x-union-id': 'union-1' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.access).toEqual(ACCESS);
  });

  it('rejects a request without x-union-id', async () => {
    const { guard } = createGuard();
    const request = { headers: {} } as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects unknown or left employees', async () => {
    const { guard } = createGuard();
    const request = { headers: { 'x-union-id': 'left-union' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accepts the first value when the header is repeated', async () => {
    const { guard } = createGuard();
    const request = {
      headers: { 'x-union-id': ['union-1', 'union-2'] },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });
});
