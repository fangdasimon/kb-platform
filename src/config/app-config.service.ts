import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from './env.schema';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {
    if (this.nodeEnv === 'production' && this.authDevMode) {
      throw new Error('AUTH_DEV_MODE must be false when NODE_ENV=production');
    }
    const oauthRedirect = this.feishuOAuthRedirectUri;
    if (this.nodeEnv === 'production' && oauthRedirect && !oauthRedirect.startsWith('https://')) {
      throw new Error('FEISHU_OAUTH_REDIRECT_URI must use https when NODE_ENV=production');
    }
  }

  get nodeEnv(): Env['NODE_ENV'] {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get port(): Env['PORT'] {
    return this.config.get('PORT', { infer: true });
  }

  get serviceName(): Env['SERVICE_NAME'] {
    return this.config.get('SERVICE_NAME', { infer: true });
  }

  get metricsPort(): Env['METRICS_PORT'] {
    return this.config.get('METRICS_PORT', { infer: true });
  }

  get chatTimeoutMs(): Env['CHAT_TIMEOUT_MS'] {
    return this.config.get('CHAT_TIMEOUT_MS', { infer: true });
  }

  get embeddingTimeoutMs(): Env['EMBEDDING_TIMEOUT_MS'] {
    return this.config.get('EMBEDDING_TIMEOUT_MS', { infer: true });
  }

  get rerankTimeoutMs(): Env['RERANK_TIMEOUT_MS'] {
    return this.config.get('RERANK_TIMEOUT_MS', { infer: true });
  }

  get modelMaxAttempts(): Env['MODEL_MAX_ATTEMPTS'] {
    return this.config.get('MODEL_MAX_ATTEMPTS', { infer: true });
  }

  get modelRetryBaseMs(): Env['MODEL_RETRY_BASE_MS'] {
    return this.config.get('MODEL_RETRY_BASE_MS', { infer: true });
  }

  get modelRetryMaxMs(): Env['MODEL_RETRY_MAX_MS'] {
    return this.config.get('MODEL_RETRY_MAX_MS', { infer: true });
  }

  get modelCircuitFailureThreshold(): Env['MODEL_CIRCUIT_FAILURE_THRESHOLD'] {
    return this.config.get('MODEL_CIRCUIT_FAILURE_THRESHOLD', { infer: true });
  }

  get modelCircuitCooldownMs(): Env['MODEL_CIRCUIT_COOLDOWN_MS'] {
    return this.config.get('MODEL_CIRCUIT_COOLDOWN_MS', { infer: true });
  }

  get modelMaxConcurrency(): Env['MODEL_MAX_CONCURRENCY'] {
    return this.config.get('MODEL_MAX_CONCURRENCY', { infer: true });
  }

  get modelQueueTimeoutMs(): Env['MODEL_QUEUE_TIMEOUT_MS'] {
    return this.config.get('MODEL_QUEUE_TIMEOUT_MS', { infer: true });
  }

  get rateLimitEnabled(): Env['RATE_LIMIT_ENABLED'] {
    return this.config.get('RATE_LIMIT_ENABLED', { infer: true });
  }

  get rateLimitPerMinute(): Env['RATE_LIMIT_PER_MINUTE'] {
    return this.config.get('RATE_LIMIT_PER_MINUTE', { infer: true });
  }

  get rateLimitBurst(): Env['RATE_LIMIT_BURST'] {
    return this.config.get('RATE_LIMIT_BURST', { infer: true });
  }

  get rateLimitGlobalPerMinute(): Env['RATE_LIMIT_GLOBAL_PER_MINUTE'] {
    return this.config.get('RATE_LIMIT_GLOBAL_PER_MINUTE', { infer: true });
  }

  /** Trusted proxy ranges for Express; an empty list ignores X-Forwarded-For. */
  get trustProxy(): Env['TRUST_PROXY'] {
    return this.config.get('TRUST_PROXY', { infer: true });
  }

  get authDevMode(): boolean {
    return this.config.get('AUTH_DEV_MODE', { infer: true }) ?? this.nodeEnv !== 'production';
  }

  get sessionTtlSeconds(): Env['SESSION_TTL_SECONDS'] {
    return this.config.get('SESSION_TTL_SECONDS', { infer: true });
  }

  get sessionCookieName(): Env['SESSION_COOKIE_NAME'] {
    return this.config.get('SESSION_COOKIE_NAME', { infer: true });
  }

  get sessionCookieSecure(): boolean {
    return (
      this.config.get('SESSION_COOKIE_SECURE', { infer: true }) ?? this.nodeEnv === 'production'
    );
  }

  get feishuOAuthRedirectUri(): string | undefined {
    return this.config.get('FEISHU_OAUTH_REDIRECT_URI', { infer: true });
  }

  get feishuOAuthEnabled(): boolean {
    return Boolean(this.feishuOAuthRedirectUri);
  }

  get feishuOAuthAuthorizeUrl(): Env['FEISHU_OAUTH_AUTHORIZE_URL'] {
    return this.config.get('FEISHU_OAUTH_AUTHORIZE_URL', { infer: true });
  }

  get feishuOAuthTokenUrl(): Env['FEISHU_OAUTH_TOKEN_URL'] {
    return this.config.get('FEISHU_OAUTH_TOKEN_URL', { infer: true });
  }

  get feishuOAuthUserInfoUrl(): Env['FEISHU_OAUTH_USERINFO_URL'] {
    return this.config.get('FEISHU_OAUTH_USERINFO_URL', { infer: true });
  }

  get feishuOAuthStateTtlSeconds(): Env['FEISHU_OAUTH_STATE_TTL_SECONDS'] {
    return this.config.get('FEISHU_OAUTH_STATE_TTL_SECONDS', { infer: true });
  }

  get retentionCleanupEnabled(): Env['RETENTION_CLEANUP_ENABLED'] {
    return this.config.get('RETENTION_CLEANUP_ENABLED', { infer: true });
  }

  get auditRetentionDays(): Env['AUDIT_RETENTION_DAYS'] {
    return this.config.get('AUDIT_RETENTION_DAYS', { infer: true });
  }

  get messageRetentionDays(): Env['MESSAGE_RETENTION_DAYS'] {
    return this.config.get('MESSAGE_RETENTION_DAYS', { infer: true });
  }

  get retentionBatchSize(): Env['RETENTION_BATCH_SIZE'] {
    return this.config.get('RETENTION_BATCH_SIZE', { infer: true });
  }

  get retentionCleanupIntervalMs(): Env['RETENTION_CLEANUP_INTERVAL_MS'] {
    return this.config.get('RETENTION_CLEANUP_INTERVAL_MS', { infer: true });
  }

  get logFullContent(): Env['LOG_FULL_CONTENT'] {
    return this.config.get('LOG_FULL_CONTENT', { infer: true });
  }

  get logLevel(): Env['LOG_LEVEL'] {
    return this.config.get('LOG_LEVEL', { infer: true });
  }

  get sentryDsn(): Env['SENTRY_DSN'] {
    return this.config.get('SENTRY_DSN', { infer: true });
  }

  get sentryEnvironment(): Env['SENTRY_ENVIRONMENT'] {
    return this.config.get('SENTRY_ENVIRONMENT', { infer: true });
  }

  get appRelease(): Env['APP_RELEASE'] {
    return this.config.get('APP_RELEASE', { infer: true });
  }

  get databaseUrl(): Env['DATABASE_URL'] {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  get dbPoolMax(): Env['DB_POOL_MAX'] {
    return this.config.get('DB_POOL_MAX', { infer: true });
  }

  get redisUrl(): Env['REDIS_URL'] {
    return this.config.get('REDIS_URL', { infer: true });
  }

  get docreaderAddr(): Env['DOCREADER_ADDR'] {
    return this.config.get('DOCREADER_ADDR', { infer: true });
  }

  get modelBaseUrl(): Env['MODEL_BASE_URL'] {
    return this.config.get('MODEL_BASE_URL', { infer: true });
  }

  get modelApiKey(): Env['MODEL_API_KEY'] {
    return this.config.get('MODEL_API_KEY', { infer: true });
  }

  get chatModel(): Env['CHAT_MODEL'] {
    return this.config.get('CHAT_MODEL', { infer: true });
  }

  get rerankModel(): Env['RERANK_MODEL'] {
    return this.config.get('RERANK_MODEL', { infer: true });
  }

  get embeddingModel(): Env['EMBEDDING_MODEL'] {
    return this.config.get('EMBEDDING_MODEL', { infer: true });
  }

  get embeddingDim(): Env['EMBEDDING_DIM'] {
    return this.config.get('EMBEDDING_DIM', { infer: true });
  }

  get qaKbId(): Env['QA_KB_ID'] {
    return this.config.get('QA_KB_ID', { infer: true });
  }

  get hrMockFixturePath(): Env['HR_MOCK_FIXTURE_PATH'] {
    return this.config.get('HR_MOCK_FIXTURE_PATH', { infer: true });
  }

  get orgSyncEnabled(): Env['ORG_SYNC_ENABLED'] {
    return this.config.get('ORG_SYNC_ENABLED', { infer: true });
  }

  get orgSyncIntervalMs(): Env['ORG_SYNC_INTERVAL_MS'] {
    return this.config.get('ORG_SYNC_INTERVAL_MS', { infer: true });
  }

  get orgFullSyncIntervalMs(): Env['ORG_FULL_SYNC_INTERVAL_MS'] {
    return this.config.get('ORG_FULL_SYNC_INTERVAL_MS', { infer: true });
  }

  get s3Endpoint(): Env['S3_ENDPOINT'] {
    return this.config.get('S3_ENDPOINT', { infer: true });
  }

  get s3Region(): Env['S3_REGION'] {
    return this.config.get('S3_REGION', { infer: true });
  }

  get s3Bucket(): Env['S3_BUCKET'] {
    return this.config.get('S3_BUCKET', { infer: true });
  }

  get s3AccessKeyId(): Env['S3_ACCESS_KEY_ID'] {
    return this.config.get('S3_ACCESS_KEY_ID', { infer: true });
  }

  get s3SecretAccessKey(): Env['S3_SECRET_ACCESS_KEY'] {
    return this.config.get('S3_SECRET_ACCESS_KEY', { infer: true });
  }

  get s3ForcePathStyle(): Env['S3_FORCE_PATH_STYLE'] {
    return this.config.get('S3_FORCE_PATH_STYLE', { infer: true });
  }

  get feishuAppId(): Env['FEISHU_APP_ID'] {
    return this.config.get('FEISHU_APP_ID', { infer: true });
  }

  get feishuAppSecret(): Env['FEISHU_APP_SECRET'] {
    return this.config.get('FEISHU_APP_SECRET', { infer: true });
  }

  get feishuBotMode(): Env['FEISHU_BOT_MODE'] {
    return this.config.get('FEISHU_BOT_MODE', { infer: true });
  }

  get feishuEnabled(): Env['FEISHU_ENABLED'] {
    return this.config.get('FEISHU_ENABLED', { infer: true });
  }
}
