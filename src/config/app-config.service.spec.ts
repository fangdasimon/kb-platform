import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';

import { AppConfigService } from './app-config.service';
import { type Env, validateEnv } from './env.schema';

const BASE_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/kb?schema=public',
  REDIS_URL: 'redis://localhost:6379/0',
  DOCREADER_ADDR: '127.0.0.1:50051',
  MODEL_BASE_URL: 'http://127.0.0.1:8100/v1',
  MODEL_API_KEY: 'test-model-key',
  CHAT_MODEL: 'test-chat',
  EMBEDDING_MODEL: 'test-embedding',
  EMBEDDING_DIM: '1024',
  QA_KB_ID: '00000000-0000-4000-8000-000000000001',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'kb-files',
  S3_ACCESS_KEY_ID: 'minioadmin',
  S3_SECRET_ACCESS_KEY: 'minioadmin',
  S3_FORCE_PATH_STYLE: 'true',
  FEISHU_APP_ID: 'cli_test',
  FEISHU_APP_SECRET: 'test-secret',
  FEISHU_BOT_MODE: 'websocket',
  FEISHU_ENABLED: 'false',
};

function service(overrides: Record<string, string> = {}): AppConfigService {
  const env = validateEnv({ ...BASE_ENV, ...overrides });
  return new AppConfigService(new ConfigService<Env, true>(env));
}

describe('AppConfigService auth session defaults', () => {
  it('enables dev auth outside production and disables it in production', () => {
    expect(service().authDevMode).toBe(true);
    expect(service({ NODE_ENV: 'production' }).authDevMode).toBe(false);
  });

  it('refuses AUTH_DEV_MODE in production', () => {
    expect(() => service({ NODE_ENV: 'production', AUTH_DEV_MODE: 'true' })).toThrow(
      /AUTH_DEV_MODE must be false/,
    );
  });

  it('requires https for the OAuth redirect in production', () => {
    expect(() =>
      service({
        NODE_ENV: 'production',
        FEISHU_OAUTH_REDIRECT_URI: 'http://kb.test/auth/feishu/callback',
      }),
    ).toThrow(/FEISHU_OAUTH_REDIRECT_URI must use https/);
  });

  it('defaults cookie security by environment and accepts an override', () => {
    expect(service().sessionCookieSecure).toBe(false);
    expect(service({ NODE_ENV: 'production' }).sessionCookieSecure).toBe(true);
    expect(
      service({ NODE_ENV: 'production', SESSION_COOKIE_SECURE: 'false' }).sessionCookieSecure,
    ).toBe(false);
  });

  it('exposes trusted proxy ranges for Express', () => {
    expect(service().trustProxy).toEqual([]);
    expect(service({ TRUST_PROXY: 'loopback,uniquelocal' }).trustProxy).toEqual([
      'loopback',
      'uniquelocal',
    ]);
  });
});
