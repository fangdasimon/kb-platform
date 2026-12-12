import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { readCookie } from '../src/common/http/cookie';
import { AppConfigModule } from '../src/config/app-config.module';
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

const SOURCE = 'auth-oauth-test';
const EMPLOYEE = '00000000-0000-4000-8000-00000000e101';

interface OAuthResponse {
  headers: Record<string, string | string[]>;
  status?: number;
  location?: string;
  setHeader: (name: string, value: string | string[]) => void;
  redirect: (status: number, url: string) => void;
}

function createResponse(): OAuthResponse {
  const response: OAuthResponse = {
    headers: {},
    setHeader: (name, value) => {
      response.headers[name.toLowerCase()] = value;
    },
    redirect: (status, url) => {
      response.status = status;
      response.location = url;
    },
  };
  return response;
}

function cookieValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    const session = value.find((entry) => entry.startsWith('kb_session='));
    return session ?? '';
  }
  return value ?? '';
}

function setCookieHeader(response: OAuthResponse): string {
  const header = response.headers['set-cookie'];
  return Array.isArray(header) ? header.join('\n') : (header ?? '');
}

function stateFrom(response: OAuthResponse): string {
  const header = response.headers['set-cookie'];
  const raw = Array.isArray(header) ? header[0] : header;
  const state = raw ? readCookie(raw.split(';')[0], 'kb_oauth_state') : null;
  if (!state) {
    throw new Error('missing oauth state cookie');
  }
  return state;
}

function stubFeishu(unionId: string): ReturnType<typeof vi.fn> {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 0, access_token: 'user-token' }), { status: 200 }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 0, data: { union_id: unionId } }), { status: 200 }),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Feishu OAuth login', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let controller: AuthController;
  let sessions: AuthSessionService;
  let guard: EmployeeAuthGuard;

  async function cleanup(): Promise<void> {
    await prisma.auditLog.deleteMany({
      where: {
        action: { in: ['auth.login', 'auth.login_failed'] },
        resourceType: 'employee',
        OR: [{ resourceId: EMPLOYEE }, { resourceId: null }],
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

    await cleanup();
    await prisma.employee.create({
      data: {
        id: EMPLOYEE,
        unionId: 'oauth-union',
        name: 'OAuth User',
        status: 'active',
        employeeNo: 'OAUTH-001',
        email: null,
        title: null,
        source: SOURCE,
        syncedAt: new Date(),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (prisma) {
      await cleanup();
    }
    await moduleRef?.close();
  });

  function request(cookie: string): AuthenticatedRequest {
    return {
      method: 'GET',
      headers: { cookie },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as AuthenticatedRequest;
  }

  it('completes start → callback → session and rejects a state replay', async () => {
    const start = createResponse();
    await controller.feishuStart(start as never);
    expect(start.status).toBe(302);
    const authorize = new URL(start.location!);
    expect(authorize.searchParams.get('client_id')).toBe('cli_test');
    const state = authorize.searchParams.get('state')!;
    expect(stateFrom(start)).toBe(state);
    const stateCookie = setCookieHeader(start);
    expect(stateCookie).toContain('HttpOnly');
    expect(stateCookie).toContain('SameSite=Lax');
    expect(stateCookie).toContain('Path=/auth/feishu');
    expect(stateCookie).not.toContain('Secure');

    stubFeishu('oauth-union');
    const callback = createResponse();
    await controller.feishuCallback(
      'code-1',
      state,
      request(`kb_oauth_state=${state}`),
      callback as never,
    );
    expect(callback.status).toBe(302);
    expect(callback.location).toBe('/ui/');
    const sessionCookie = cookieValue(callback.headers['set-cookie']);
    const sessionId = readCookie(sessionCookie.split(';')[0] ?? '', 'kb_session');
    expect(sessionId).not.toBeNull();
    expect(await sessions.find(sessionId!)).not.toBeNull();

    const authed = request(`kb_session=${sessionId}`);
    await expect(
      guard.canActivate({ switchToHttp: () => ({ getRequest: () => authed }) } as never),
    ).resolves.toBe(true);
    expect(controller.me(authed)).toMatchObject({
      employeeId: EMPLOYEE,
      csrfToken: expect.any(String),
    });

    const replay = createResponse();
    await controller.feishuCallback(
      'code-1',
      state,
      request(`kb_oauth_state=${state}`),
      replay as never,
    );
    expect(replay.location).toBe('/ui/login?error=oauth');
    const failed = await prisma.auditLog.findFirst({
      where: { action: 'auth.login_failed', reason: 'OAUTH_STATE_INVALID', ip: '127.0.0.1' },
    });
    expect(failed).not.toBeNull();
  });

  it('rejects a valid state that does not match the browser cookie', async () => {
    const first = createResponse();
    await controller.feishuStart(first as never);
    const stateA = stateFrom(first);
    const second = createResponse();
    await controller.feishuStart(second as never);
    const stateB = stateFrom(second);
    expect(stateA).not.toBe(stateB);

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = createResponse();
    await controller.feishuCallback(
      'code',
      stateB,
      request(`kb_oauth_state=${stateA}`),
      response as never,
    );

    expect(response.location).toBe('/ui/login?error=oauth');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setCookieHeader(response)).not.toContain('kb_session=');
    const failed = await prisma.auditLog.findFirst({
      where: { action: 'auth.login_failed', reason: 'OAUTH_STATE_INVALID', ip: '127.0.0.1' },
    });
    expect(failed).not.toBeNull();
  });

  it('rejects an employee outside the org and audits it', async () => {
    const start = createResponse();
    await controller.feishuStart(start as never);
    const state = stateFrom(start);
    stubFeishu('unknown-union');

    const response = createResponse();
    await controller.feishuCallback(
      'code',
      state,
      request(`kb_oauth_state=${state}`),
      response as never,
    );
    expect(response.location).toBe('/ui/login?error=oauth');
    expect(setCookieHeader(response)).not.toContain('kb_session=');
    const failed = await prisma.auditLog.findFirst({
      where: { action: 'auth.login_failed', reason: 'UNKNOWN_OR_INACTIVE', ip: '127.0.0.1' },
    });
    expect(failed).not.toBeNull();
  });

  it('refuses OAuth login for a left employee', async () => {
    await prisma.employee.update({ where: { id: EMPLOYEE }, data: { status: 'left' } });
    const start = createResponse();
    await controller.feishuStart(start as never);
    const state = stateFrom(start);
    stubFeishu('oauth-union');

    const response = createResponse();
    await controller.feishuCallback(
      'code',
      state,
      request(`kb_oauth_state=${state}`),
      response as never,
    );
    expect(response.location).toBe('/ui/login?error=oauth');
    expect(setCookieHeader(response)).not.toContain('kb_session=');
  });
});
