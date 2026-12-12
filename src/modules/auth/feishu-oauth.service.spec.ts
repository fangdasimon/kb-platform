import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { FeishuOAuthError, FeishuOAuthService } from './feishu-oauth.service';

function service(overrides: Partial<Record<string, string | undefined>> = {}): FeishuOAuthService {
  const config = {
    feishuAppId: 'cli_test',
    feishuAppSecret: 'secret-test',
    feishuOAuthRedirectUri: 'https://kb.test/auth/feishu/callback',
    feishuOAuthAuthorizeUrl: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
    feishuOAuthTokenUrl: 'https://accounts.feishu.cn/oauth/v3/token',
    feishuOAuthUserInfoUrl: 'https://open.feishu.cn/open-apis/authen/v1/user_info',
    ...overrides,
  } as unknown as AppConfigService;
  return new FeishuOAuthService(config);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FeishuOAuthService', () => {
  it('builds the authorize URL with state and registered redirect', () => {
    const url = new URL(service().authorizeUrl('state-1'));
    expect(url.origin + url.pathname).toBe(
      'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
    );
    expect(url.searchParams.get('client_id')).toBe('cli_test');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('https://kb.test/auth/feishu/callback');
    expect(url.searchParams.get('state')).toBe('state-1');
  });

  it('exchanges the code and returns union_id', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 0, access_token: 'user-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 0, data: { union_id: 'union-1' } }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(service().exchange('code-1')).resolves.toEqual({ unionId: 'union-1' });

    const tokenCall = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(tokenCall[0]).toBe('https://accounts.feishu.cn/oauth/v3/token');
    expect(JSON.parse(tokenCall[1].body as string)).toEqual({
      grant_type: 'authorization_code',
      client_id: 'cli_test',
      client_secret: 'secret-test',
      code: 'code-1',
      redirect_uri: 'https://kb.test/auth/feishu/callback',
    });

    const userCall = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(userCall[0]).toBe('https://open.feishu.cn/open-apis/authen/v1/user_info');
    expect((userCall[1].headers as Record<string, string>).authorization).toBe('Bearer user-token');
  });

  it('rejects token failures and missing union_id', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 200 }),
        ),
    );
    await expect(service().exchange('bad')).rejects.toMatchObject({
      code: 'TOKEN_EXCHANGE_FAILED',
    });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 0, access_token: 'user-token' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 }),
        ),
    );
    await expect(service().exchange('code')).rejects.toMatchObject({
      code: 'USER_INFO_FAILED',
    });
  });

  it('refuses to build a URL without a redirect uri', () => {
    expect(() => service({ feishuOAuthRedirectUri: undefined }).authorizeUrl('s')).toThrow(
      FeishuOAuthError,
    );
  });
});
