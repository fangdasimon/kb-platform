import { type ExecutionContext } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readCookie } from '../src/common/http/cookie';
import { AppConfigModule } from '../src/config/app-config.module';
import { AppConfigService } from '../src/config/app-config.service';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { AclModule } from '../src/modules/acl/acl.module';
import { AuditModule } from '../src/modules/audit/audit.module';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthModule } from '../src/modules/auth/auth.module';
import { AuthSessionService } from '../src/modules/auth/auth-session.service';
import {
  type AuthenticatedRequest,
  EmployeeAuthGuard,
} from '../src/modules/auth/employee-auth.guard';

const SOURCE = 'auth-session-test';
const EMPLOYEE = '00000000-0000-4000-8000-00000000e001';
const UNKNOWN_UNION = 'auth-session-unknown';

interface CookieResponse {
  headers: Record<string, string>;
  setHeader: (name: string, value: string) => void;
}

function createResponse(): CookieResponse {
  const response: CookieResponse = {
    headers: {},
    setHeader: (name, value) => {
      response.headers[name.toLowerCase()] = value;
    },
  };
  return response;
}

function contextFor(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function sessionIdFrom(setCookie: string | undefined): string {
  const id = setCookie ? readCookie(setCookie.split(';')[0], 'kb_session') : null;
  if (!id) {
    throw new Error(`missing session cookie: ${setCookie ?? '(none)'}`);
  }
  return id;
}

describe('admin auth session', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let controller: AuthController;
  let sessions: AuthSessionService;
  let guard: EmployeeAuthGuard;
  let config: AppConfigService;

  async function cleanup(): Promise<void> {
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { resourceType: 'employee', resourceId: EMPLOYEE },
          { action: 'auth.login_failed', resourceType: 'employee', resourceId: null },
        ],
      },
    });
    await prisma.aclGroupMember.deleteMany({ where: { subjectId: EMPLOYEE } });
    await prisma.employee.deleteMany({ where: { id: EMPLOYEE } });
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, AclModule, AuditModule, AuthModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    controller = moduleRef.get(AuthController);
    sessions = moduleRef.get(AuthSessionService);
    guard = moduleRef.get(EmployeeAuthGuard);
    config = moduleRef.get(AppConfigService);

    await cleanup();
    await prisma.employee.create({
      data: {
        id: EMPLOYEE,
        unionId: 'auth-session-union',
        name: 'Auth Session User',
        status: 'active',
        employeeNo: 'AUTH-001',
        email: null,
        title: null,
        source: SOURCE,
        syncedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  it('creates a httpOnly session cookie on dev login and resolves it', async () => {
    const response = createResponse();
    const request = {
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as AuthenticatedRequest;

    const me = await controller.devLogin(
      { unionId: 'auth-session-union' },
      request,
      response as never,
    );

    expect(me).toMatchObject({
      employeeId: EMPLOYEE,
      name: 'Auth Session User',
      roles: { platformAdmin: false, knowledgeAdmin: false },
      csrfToken: expect.any(String),
    });
    const setCookie = response.headers['set-cookie'];
    expect(setCookie).toContain('kb_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain('Secure');

    const sessionId = sessionIdFrom(setCookie);
    expect(await sessions.find(sessionId)).toMatchObject({
      employeeId: EMPLOYEE,
      unionId: 'auth-session-union',
    });

    const sessionRequest = {
      method: 'GET',
      headers: { cookie: `kb_session=${sessionId}` },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(contextFor(sessionRequest))).resolves.toBe(true);
    expect(controller.me(sessionRequest)).toMatchObject({
      employeeId: EMPLOYEE,
      csrfToken: me.csrfToken,
    });

    const loginAudits = await prisma.auditLog.count({
      where: { actorId: EMPLOYEE, action: 'auth.login', result: 'allowed' },
    });
    expect(loginAudits).toBe(1);
  });

  it('requires csrf for session writes', async () => {
    const response = createResponse();
    const login = await controller.devLogin(
      { unionId: 'auth-session-union' },
      { headers: {}, socket: {} } as unknown as AuthenticatedRequest,
      response as never,
    );
    const sessionId = sessionIdFrom(response.headers['set-cookie']);

    const write = {
      method: 'POST',
      headers: { cookie: `kb_session=${sessionId}` },
      socket: {},
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(contextFor(write))).rejects.toMatchObject({
      response: { error: { code: 'CSRF_INVALID' } },
    });

    const signed = {
      method: 'POST',
      headers: {
        cookie: `kb_session=${sessionId}`,
        'x-csrf-token': login.csrfToken,
      },
      socket: {},
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(contextFor(signed))).resolves.toBe(true);
  });

  it('rotates the session on login and destroys the old one', async () => {
    const first = createResponse();
    await controller.devLogin(
      { unionId: 'auth-session-union' },
      { headers: {}, socket: {} } as unknown as AuthenticatedRequest,
      first as never,
    );
    const firstId = sessionIdFrom(first.headers['set-cookie']);

    const second = createResponse();
    await controller.devLogin(
      { unionId: 'auth-session-union' },
      {
        headers: { cookie: `kb_session=${firstId}` },
        socket: {},
      } as unknown as AuthenticatedRequest,
      second as never,
    );
    const secondId = sessionIdFrom(second.headers['set-cookie']);

    expect(secondId).not.toBe(firstId);
    expect(await sessions.find(firstId)).toBeNull();
    expect(await sessions.find(secondId)).not.toBeNull();
  });

  it('logs out: destroys the session and clears the cookie', async () => {
    const response = createResponse();
    const login = await controller.devLogin(
      { unionId: 'auth-session-union' },
      { headers: {}, socket: {} } as unknown as AuthenticatedRequest,
      response as never,
    );
    const sessionId = sessionIdFrom(response.headers['set-cookie']);
    const request = {
      method: 'POST',
      headers: {
        cookie: `kb_session=${sessionId}`,
        'x-csrf-token': login.csrfToken,
      },
      access: undefined,
      socket: {},
    } as unknown as AuthenticatedRequest;
    await guard.canActivate(contextFor(request));

    const logoutResponse = createResponse();
    await controller.logout(request, logoutResponse as never);

    expect(logoutResponse.headers['set-cookie']).toContain('Max-Age=0');
    expect(await sessions.find(sessionId)).toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { actorId: EMPLOYEE, action: 'auth.logout', result: 'allowed' },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects a bogus cookie without falling back to a valid dev header', async () => {
    const request = {
      method: 'GET',
      headers: { cookie: 'kb_session=missing', 'x-union-id': 'auth-session-union' },
      socket: {},
    } as unknown as AuthenticatedRequest;

    await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
      response: { error: { code: 'UNAUTHENTICATED' } },
    });
  });

  it('revokes an existing session when the employee leaves', async () => {
    const response = createResponse();
    await controller.devLogin(
      { unionId: 'auth-session-union' },
      { headers: {}, socket: {} } as unknown as AuthenticatedRequest,
      response as never,
    );
    const sessionId = sessionIdFrom(response.headers['set-cookie']);
    await prisma.employee.update({ where: { id: EMPLOYEE }, data: { status: 'left' } });

    const request = {
      method: 'GET',
      headers: { cookie: `kb_session=${sessionId}` },
      socket: {},
    } as unknown as AuthenticatedRequest;
    await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
      response: { error: { code: 'FORBIDDEN' } },
    });
    expect(await sessions.find(sessionId)).toBeNull();
  });

  it('audits unknown employees on dev login', async () => {
    await expect(
      controller.devLogin(
        { unionId: UNKNOWN_UNION },
        { headers: {}, socket: { remoteAddress: '127.0.0.1' } } as unknown as AuthenticatedRequest,
        createResponse() as never,
      ),
    ).rejects.toMatchObject({ status: 403 });

    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'auth.login_failed',
        result: 'denied',
        reason: 'UNKNOWN_OR_INACTIVE',
        ip: '127.0.0.1',
      },
    });
    expect(audit).not.toBeNull();
    expect(config.authDevMode).toBe(true);
  });
});
