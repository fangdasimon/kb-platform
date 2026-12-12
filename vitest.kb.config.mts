import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2022',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['test/**/*.kb-spec.ts'],
    env: {
      NODE_ENV: 'test',
      PORT: '3000',
      LOG_FULL_CONTENT: 'false',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/kb?schema=public',
      REDIS_URL: 'redis://127.0.0.1:6379/0',
      DOCREADER_ADDR: '127.0.0.1:50051',
      MODEL_BASE_URL: 'http://127.0.0.1:8100/v1',
      MODEL_API_KEY: 'test-model-key',
      CHAT_MODEL: 'test-chat',
      QA_KB_ID: '00000000-0000-4000-8000-000000000001',
      EMBEDDING_MODEL: 'test-embedding',
      EMBEDDING_DIM: '1024',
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
      AUTH_DEV_MODE: 'true',
      SESSION_COOKIE_SECURE: 'false',
      FEISHU_OAUTH_REDIRECT_URI: 'https://kb.test/auth/feishu/callback',
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
    clearMocks: true,
    // KB tests share the platform/knowledge-admin ACL groups; run files
    // sequentially so one file's cleanup cannot delete a group another uses.
    fileParallelism: false,
  },
});
