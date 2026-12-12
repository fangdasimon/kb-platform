import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import type { UserAccess } from '../acl/acl.types';
import type { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import type { AuthSessionService } from './auth-session.service';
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

function createGuard(
  overrides: { devMode?: boolean; session?: Record<string, string> | null } = {},
) {
  const resolve = vi.fn((unionId: string | undefined) =>
    Promise.resolve(unionId === 'union-1' ? ACCESS : null),
  );
  const record = vi.fn().mockResolvedValue(undefined);
  const find = vi.fn().mockResolvedValue(overrides.session ?? null);
  const destroy = vi.fn().mockResolvedValue(undefined);
  return {
    guard: new EmployeeAuthGuard(
      { resolve } as unknown as AuthService,
      { record } as unknown as AuditService,
      { find, destroy } as unknown as AuthSessionService,
      {
        authDevMode: overrides.devMode ?? true,
        sessionCookieName: 'kb_session',
      } as unknown as AppConfigService,
    ),
    resolve,
    record,
    find,
    destroy,
  };
}

describe('EmployeeAuthGuard', () => {
  it('attaches the resolved employee for the dev header without per-request audit', async () => {
    const { guard, record } = createGuard();
    const request = { headers: { 'x-union-id': 'union-1' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.access).toEqual(ACCESS);
    expect(record).not.toHaveBeenCalled();
  });

  it('rejects a request without identity', async () => {
    const { guard, record } = createGuard();
    const request = { headers: {} } as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.login_failed',
        result: 'denied',
        reason: 'MISSING_IDENTITY',
      }),
    );
  });

  it('records the trusted proxy client address instead of the socket peer', async () => {
    const { guard, record } = createGuard();
    const request = {
      headers: {},
      ip: '203.0.113.9',
      socket: { remoteAddress: '172.18.0.5' },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ ip: '203.0.113.9' }));
  });

  it('rejects unknown or left employees', async () => {
    const { guard, record } = createGuard();
    const request = { headers: { 'x-union-id': 'left-union' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(ForbiddenException);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.login_failed',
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

  it('rejects the dev header when AUTH_DEV_MODE is off', async () => {
    const { guard, record } = createGuard({ devMode: false });
    const request = { headers: { 'x-union-id': 'union-1' } } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'denied', reason: 'SESSION_REQUIRED' }),
    );
  });

  it('authenticates a session cookie and attaches the csrf token', async () => {
    const { guard, record } = createGuard({
      session: { employeeId: 'employee-1', unionId: 'union-1', csrfToken: 'csrf-1' },
    });
    const request = {
      method: 'GET',
      headers: { cookie: 'kb_session=session-1' },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.access).toEqual(ACCESS);
    expect(request.session).toEqual({ id: 'session-1', csrfToken: 'csrf-1' });
    expect(record).not.toHaveBeenCalled();
  });

  it('requires the csrf token for session write requests', async () => {
    const { guard, record } = createGuard({
      session: { employeeId: 'employee-1', unionId: 'union-1', csrfToken: 'csrf-1' },
    });
    const request = {
      method: 'POST',
      headers: { cookie: 'kb_session=session-1' },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(ForbiddenException);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.csrf', reason: 'CSRF_INVALID' }),
    );
  });

  it('accepts a session write with the matching csrf token', async () => {
    const { guard } = createGuard({
      session: { employeeId: 'employee-1', unionId: 'union-1', csrfToken: 'csrf-1' },
    });
    const request = {
      method: 'POST',
      headers: { cookie: 'kb_session=session-1', 'x-csrf-token': 'csrf-1' },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });

  it('rejects an expired session', async () => {
    const { guard, record } = createGuard();
    const request = {
      method: 'GET',
      headers: { cookie: 'kb_session=missing' },
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'denied', reason: 'SESSION_EXPIRED' }),
    );
  });
});
