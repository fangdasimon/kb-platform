import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';

const OAUTH_TIMEOUT_MS = 10_000;

export type FeishuOAuthErrorCode = 'NOT_CONFIGURED' | 'TOKEN_EXCHANGE_FAILED' | 'USER_INFO_FAILED';

export class FeishuOAuthError extends Error {
  constructor(
    public readonly code: FeishuOAuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FeishuOAuthError';
  }
}

interface TokenResponse {
  code?: number;
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface UserInfoResponse {
  code?: number;
  msg?: string;
  data?: { union_id?: string };
}

@Injectable()
export class FeishuOAuthService {
  constructor(private readonly config: AppConfigService) {}

  authorizeUrl(state: string): string {
    const redirectUri = this.config.feishuOAuthRedirectUri;
    if (!redirectUri) {
      throw new FeishuOAuthError('NOT_CONFIGURED', 'Feishu OAuth is not configured');
    }
    const url = new URL(this.config.feishuOAuthAuthorizeUrl);
    url.searchParams.set('client_id', this.config.feishuAppId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  async exchange(code: string): Promise<{ unionId: string }> {
    const redirectUri = this.config.feishuOAuthRedirectUri;
    if (!redirectUri) {
      throw new FeishuOAuthError('NOT_CONFIGURED', 'Feishu OAuth is not configured');
    }

    const tokenResponse = await fetch(this.config.feishuOAuthTokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: this.config.feishuAppId,
        client_secret: this.config.feishuAppSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
    const token = (await tokenResponse.json().catch(() => ({}))) as TokenResponse;
    if (
      !tokenResponse.ok ||
      token.error ||
      (token.code !== undefined && token.code !== 0) ||
      !token.access_token
    ) {
      throw new FeishuOAuthError(
        'TOKEN_EXCHANGE_FAILED',
        `Feishu token exchange failed (${token.error ?? token.code ?? tokenResponse.status})`,
      );
    }

    const userResponse = await fetch(this.config.feishuOAuthUserInfoUrl, {
      method: 'GET',
      headers: { authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
    const user = (await userResponse.json().catch(() => ({}))) as UserInfoResponse;
    const unionId = user.data?.union_id;
    if (
      !userResponse.ok ||
      (user.code !== undefined && user.code !== 0) ||
      typeof unionId !== 'string' ||
      unionId.length === 0
    ) {
      throw new FeishuOAuthError(
        'USER_INFO_FAILED',
        `Feishu user info failed (${user.code ?? userResponse.status})`,
      );
    }

    return { unionId };
  }
}
