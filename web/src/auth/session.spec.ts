import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import { csrfHeaders, devLogin, loadMe, logout, setSessionForTest, type AuthMe } from './session';

const USER: AuthMe = {
  employeeId: 'employee-1',
  name: 'Admin',
  roles: { platformAdmin: true, knowledgeAdmin: false },
  directDepartments: [],
  csrfToken: 'csrf-1',
};

beforeEach(() => {
  setSessionForTest(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('auth session', () => {
  it('loads /auth/me and treats 401 as signed out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'no' } }), {
          status: 401,
        }),
      ),
    );
    await expect(loadMe(true)).resolves.toBeNull();
    expect(csrfHeaders()).toEqual({});
  });

  it('dev-logs in, stores the csrf token and sends it on logout', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(USER), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(devLogin('union-1')).resolves.toMatchObject({ employeeId: 'employee-1' });
    expect(csrfHeaders()).toEqual({ 'x-csrf-token': 'csrf-1' });

    await logout();
    const logoutCall = fetchMock.mock.calls[1] as [string, RequestInit];
    expect((logoutCall[1].headers as Record<string, string>)['x-csrf-token']).toBe('csrf-1');
    expect(csrfHeaders()).toEqual({});
  });

  it('clears the local session when logout fails', async () => {
    setSessionForTest(USER);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), { status: 401 }),
        ),
    );
    await expect(logout()).resolves.toBeUndefined();
    expect(csrfHeaders()).toEqual({});
  });

  it('throws ApiError for non-auth failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'boom' } }), {
          status: 500,
        }),
      ),
    );
    await expect(loadMe(true)).rejects.toBeInstanceOf(ApiError);
  });
});
