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
    include: ['test/**/*.queue-spec.ts'],
    env: {
      NODE_ENV: 'test',
      REDIS_URL: 'redis://127.0.0.1:6379/0',
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
    clearMocks: true,
  },
});
