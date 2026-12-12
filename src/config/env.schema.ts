import { isIP } from 'node:net';

import { z } from 'zod';

/**
 * Express `trust proxy` accepts named ranges or IP/CIDR values. Validate the
 * shape at startup so a typo fails fast instead of throwing on first request.
 */
function isTrustedProxyToken(value: string): boolean {
  if (value === 'loopback' || value === 'linklocal' || value === 'uniquelocal') {
    return true;
  }
  const [address, prefix, ...rest] = value.split('/');
  if (rest.length > 0 || address === undefined) {
    return false;
  }
  const family = isIP(address);
  if (family === 0) {
    return false;
  }
  if (prefix === undefined) {
    return true;
  }
  if (!/^\d{1,3}$/.test(prefix)) {
    return false;
  }
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Identifies this process in logs/metrics; compose sets kb-api / kb-worker.
  SERVICE_NAME: z.string().min(1).default('kb-platform'),
  LOG_FULL_CONTENT: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  SENTRY_DSN: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
  SENTRY_ENVIRONMENT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  APP_RELEASE: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  // Worker Prometheus endpoint; 0 picks a free port (tests).
  METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9464),
  // Per-attempt timeouts for model gateway calls.
  CHAT_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
  EMBEDDING_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(30_000),
  RERANK_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(15_000),
  // Bounded retries for idempotent model calls.
  MODEL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  MODEL_RETRY_BASE_MS: z.coerce.number().int().min(0).max(5_000).default(300),
  MODEL_RETRY_MAX_MS: z.coerce.number().int().min(0).max(30_000).default(2_000),
  MODEL_CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(100).default(5),
  MODEL_CIRCUIT_COOLDOWN_MS: z.coerce.number().int().min(0).max(300_000).default(30_000),
  // Per-endpoint concurrency ceiling; excess calls queue instead of hammering.
  MODEL_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(8),
  MODEL_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),
  // Ingress rate limiting (per hashed identity if present, otherwise peer IP).
  RATE_LIMIT_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(60),
  RATE_LIMIT_BURST: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_GLOBAL_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  // Comma-separated trusted reverse-proxy ranges for X-Forwarded-For. Empty
  // means proxy headers are ignored (the API is reached directly).
  TRUST_PROXY: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    )
    .refine(
      (values) => values.every(isTrustedProxyToken),
      'TRUST_PROXY must be a comma-separated list of loopback/linklocal/uniquelocal or IP/CIDR ranges',
    ),
  // v1.1 admin session. AUTH_DEV_MODE defaults to true outside production.
  AUTH_DEV_MODE: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(28_800),
  SESSION_COOKIE_NAME: z.string().min(1).default('kb_session'),
  SESSION_COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  // Feishu OAuth (v1.1 admin login). Redirect URI must be registered in the
  // Feishu developer console; empty disables the OAuth endpoints.
  FEISHU_OAUTH_REDIRECT_URI: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  FEISHU_OAUTH_AUTHORIZE_URL: z
    .url()
    .default('https://accounts.feishu.cn/open-apis/authen/v1/authorize'),
  FEISHU_OAUTH_TOKEN_URL: z.url().default('https://accounts.feishu.cn/oauth/v3/token'),
  FEISHU_OAUTH_USERINFO_URL: z
    .url()
    .default('https://open.feishu.cn/open-apis/authen/v1/user_info'),
  FEISHU_OAUTH_STATE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  // Retention cleanup (SPEC §6). Disabled by default; dry-run via CLI first.
  RETENTION_CLEANUP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).max(3_650).default(365),
  MESSAGE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3_650).default(180),
  RETENTION_BATCH_SIZE: z.coerce.number().int().min(1).max(10_000).default(1_000),
  RETENTION_CLEANUP_INTERVAL_MS: z.coerce.number().int().min(60_000).default(86_400_000),
  DATABASE_URL: z.url(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z
    .url()
    .refine((value) => /^rediss?:\/\//.test(value), 'REDIS_URL must use redis:// or rediss://'),
  DOCREADER_ADDR: z
    .string()
    .min(1)
    .refine((value) => {
      try {
        const url = new URL(`http://${value}`);
        return url.hostname.length > 0 && url.port.length > 0;
      } catch {
        return false;
      }
    }, 'DOCREADER_ADDR must be host:port'),
  MODEL_BASE_URL: z.url(),
  MODEL_API_KEY: z.string().min(1),
  CHAT_MODEL: z.string().min(1),
  RERANK_MODEL: z.string().min(1).default('qwen3-rerank'),
  EMBEDDING_MODEL: z.string().min(1),
  // The shared HNSW expression index is halfvec(1024); a different value
  // would silently bypass it (ADR-004 / docs/SPEC.md §7.3).
  EMBEDDING_DIM: z.coerce
    .number()
    .int()
    .refine((value) => value === 1024, 'EMBEDDING_DIM must be 1024 for the shared HNSW index'),
  QA_KB_ID: z.uuid(),
  // Optional JSON file for the mock HR source; defaults to the bundled fixture.
  HR_MOCK_FIXTURE_PATH: z.string().min(1).optional(),
  ORG_SYNC_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // A job change must become visible within five minutes (SPEC UC-4).
  ORG_SYNC_INTERVAL_MS: z.coerce.number().int().min(10_000).default(60_000),
  ORG_FULL_SYNC_INTERVAL_MS: z.coerce.number().int().min(60_000).default(300_000),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  FEISHU_APP_ID: z.string().min(1),
  FEISHU_APP_SECRET: z.string().min(1),
  FEISHU_BOT_MODE: z.enum(['websocket', 'webhook']).default('websocket'),
  FEISHU_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  FEISHU_VERIFICATION_TOKEN: z.string().optional(),
  FEISHU_ENCRYPT_KEY: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}
