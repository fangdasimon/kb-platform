import { describe, expect, it } from 'vitest';

import { validateEnv } from './env.schema';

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

describe('validateEnv', () => {
  it('names the missing NODE_ENV field', () => {
    expect(() => validateEnv({})).toThrowError(/NODE_ENV/);
  });

  it('names the missing DATABASE_URL field', () => {
    expect(() => validateEnv({ NODE_ENV: 'test' })).toThrowError(/DATABASE_URL/);
  });

  it('names the missing S3_BUCKET field', () => {
    expect(() => validateEnv({ ...BASE_ENV, S3_BUCKET: '' })).toThrowError(/S3_BUCKET/);
  });

  it('names the missing MODEL_API_KEY field', () => {
    expect(() => validateEnv({ ...BASE_ENV, MODEL_API_KEY: '' })).toThrowError(/MODEL_API_KEY/);
  });

  it('names the missing CHAT_MODEL field', () => {
    expect(() => validateEnv({ ...BASE_ENV, CHAT_MODEL: '' })).toThrowError(/CHAT_MODEL/);
  });

  it('rejects an embedding dimension that does not match the HNSW index', () => {
    expect(() => validateEnv({ ...BASE_ENV, EMBEDDING_DIM: '512' })).toThrowError(/EMBEDDING_DIM/);
  });

  it('names the missing DOCREADER_ADDR field', () => {
    expect(() => validateEnv({ ...BASE_ENV, DOCREADER_ADDR: '' })).toThrowError(/DOCREADER_ADDR/);
  });

  it('rejects a malformed DOCREADER_ADDR', () => {
    expect(() => validateEnv({ ...BASE_ENV, DOCREADER_ADDR: 'localhost' })).toThrowError(
      /DOCREADER_ADDR/,
    );
  });

  it('names the missing FEISHU_APP_ID field', () => {
    expect(() => validateEnv({ ...BASE_ENV, FEISHU_APP_ID: '' })).toThrowError(/FEISHU_APP_ID/);
  });

  it('applies safe defaults', () => {
    expect(validateEnv(BASE_ENV)).toEqual({
      ...BASE_ENV,
      PORT: 3000,
      SERVICE_NAME: 'kb-platform',
      METRICS_PORT: 9464,
      DB_POOL_MAX: 10,
      LOG_FULL_CONTENT: false,
      LOG_LEVEL: 'info',
      S3_FORCE_PATH_STYLE: true,
      FEISHU_ENABLED: false,
      EMBEDDING_DIM: 1024,
      RERANK_MODEL: 'qwen3-rerank',
      ORG_SYNC_ENABLED: true,
      ORG_SYNC_INTERVAL_MS: 60_000,
      ORG_FULL_SYNC_INTERVAL_MS: 300_000,
      CHAT_TIMEOUT_MS: 60_000,
      EMBEDDING_TIMEOUT_MS: 30_000,
      RERANK_TIMEOUT_MS: 15_000,
      MODEL_MAX_ATTEMPTS: 3,
      MODEL_RETRY_BASE_MS: 300,
      MODEL_RETRY_MAX_MS: 2_000,
      MODEL_CIRCUIT_FAILURE_THRESHOLD: 5,
      MODEL_CIRCUIT_COOLDOWN_MS: 30_000,
      MODEL_MAX_CONCURRENCY: 8,
      MODEL_QUEUE_TIMEOUT_MS: 30_000,
      RATE_LIMIT_ENABLED: true,
      RATE_LIMIT_PER_MINUTE: 60,
      RATE_LIMIT_BURST: 10,
      RATE_LIMIT_GLOBAL_PER_MINUTE: 600,
      TRUST_PROXY: [],
      SESSION_TTL_SECONDS: 28_800,
      SESSION_COOKIE_NAME: 'kb_session',
      FEISHU_OAUTH_AUTHORIZE_URL: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
      FEISHU_OAUTH_TOKEN_URL: 'https://accounts.feishu.cn/oauth/v3/token',
      FEISHU_OAUTH_USERINFO_URL: 'https://open.feishu.cn/open-apis/authen/v1/user_info',
      FEISHU_OAUTH_STATE_TTL_SECONDS: 300,
      RETENTION_CLEANUP_ENABLED: false,
      AUDIT_RETENTION_DAYS: 365,
      MESSAGE_RETENTION_DAYS: 180,
      RETENTION_BATCH_SIZE: 1_000,
      RETENTION_CLEANUP_INTERVAL_MS: 86_400_000,
    });
  });

  it('coerces PORT to a number', () => {
    expect(validateEnv({ ...BASE_ENV, PORT: '3100' }).PORT).toBe(3100);
  });

  it('rejects an out-of-range PORT', () => {
    expect(() => validateEnv({ ...BASE_ENV, PORT: '0' })).toThrowError(/PORT/);
  });

  it('parses LOG_FULL_CONTENT as a boolean', () => {
    expect(validateEnv({ ...BASE_ENV, LOG_FULL_CONTENT: 'true' }).LOG_FULL_CONTENT).toBe(true);
  });

  it('treats an empty SENTRY_DSN as disabled', () => {
    expect(validateEnv({ ...BASE_ENV, SENTRY_DSN: '' }).SENTRY_DSN).toBeUndefined();
  });

  it('rejects a malformed SENTRY_DSN', () => {
    expect(() => validateEnv({ ...BASE_ENV, SENTRY_DSN: 'not-a-url' })).toThrowError(/SENTRY_DSN/);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    expect(() => validateEnv({ ...BASE_ENV, LOG_LEVEL: 'loud' })).toThrowError(/LOG_LEVEL/);
  });

  it('parses S3_FORCE_PATH_STYLE as a boolean', () => {
    expect(validateEnv({ ...BASE_ENV, S3_FORCE_PATH_STYLE: 'false' }).S3_FORCE_PATH_STYLE).toBe(
      false,
    );
  });

  it('rejects an invalid DATABASE_URL', () => {
    expect(() => validateEnv({ ...BASE_ENV, DATABASE_URL: 'not-a-url' })).toThrowError(
      /DATABASE_URL/,
    );
  });

  it('rejects a non-redis REDIS_URL', () => {
    expect(() => validateEnv({ ...BASE_ENV, REDIS_URL: 'http://localhost:6379' })).toThrowError(
      /REDIS_URL/,
    );
  });

  it('defaults TRUST_PROXY to no trusted proxy', () => {
    expect(validateEnv(BASE_ENV).TRUST_PROXY).toEqual([]);
  });

  it('parses named and CIDR TRUST_PROXY ranges', () => {
    expect(
      validateEnv({
        ...BASE_ENV,
        TRUST_PROXY: 'loopback, uniquelocal, 172.18.0.0/16',
      }).TRUST_PROXY,
    ).toEqual(['loopback', 'uniquelocal', '172.18.0.0/16']);
  });

  it('rejects an unknown TRUST_PROXY range', () => {
    expect(() => validateEnv({ ...BASE_ENV, TRUST_PROXY: 'public' })).toThrowError(/TRUST_PROXY/);
  });

  it('rejects a TRUST_PROXY CIDR with an out-of-range prefix', () => {
    expect(() => validateEnv({ ...BASE_ENV, TRUST_PROXY: '10.0.0.0/33' })).toThrowError(
      /TRUST_PROXY/,
    );
  });
});
