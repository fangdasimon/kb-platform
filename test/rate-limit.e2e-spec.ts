import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, describe, expect, it } from 'vitest';

const PROCESS_TIMEOUT_MS = 15_000;

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate a free port'));
        return;
      }
      const { port } = address;
      server.close(() => resolvePort(port));
    });
  });
}

function collect(stream: NodeJS.ReadableStream): () => string {
  let output = '';
  stream.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  return () => output;
}

async function waitForHealth(port: number, getStderr: () => string): Promise<void> {
  const deadline = Date.now() + PROCESS_TIMEOUT_MS;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        return;
      }
      lastError = new Error(`/health returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Health check timed out: ${detail}\n${getStderr()}`);
}

function spawnService(cwd: string, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, [resolve('dist/main.js')], {
    cwd,
    env,
    stdio: 'pipe',
  });
}

describe('HTTP rate limiting', () => {
  let child: ChildProcessWithoutNullStreams | undefined;

  afterEach(() => {
    if (child !== undefined && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  });

  it('limits per identity, skips probes and returns Retry-After', async () => {
    const port = await getFreePort();
    const proc = spawnService(process.cwd(), {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      LOG_LEVEL: 'error',
      LOG_FULL_CONTENT: 'false',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/kb?schema=public',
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
      SENTRY_DSN: '',
      METRICS_PORT: '0',
      RATE_LIMIT_ENABLED: 'true',
      RATE_LIMIT_PER_MINUTE: '1',
      RATE_LIMIT_BURST: '1',
      RATE_LIMIT_GLOBAL_PER_MINUTE: '1000',
    });
    child = proc;
    const getStderr = collect(proc.stderr);
    await waitForHealth(port, getStderr);

    for (let index = 0; index < 4; index += 1) {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      expect(response.status).toBe(200);
    }

    const first = await fetch(`http://127.0.0.1:${port}/not-a-route`, {
      headers: { 'x-union-id': 'union-a', 'x-request-id': 'rl-request-1' },
    });
    expect(first.status).toBe(404);

    const limited = await fetch(`http://127.0.0.1:${port}/not-a-route`, {
      headers: { 'x-union-id': 'union-a', 'x-request-id': 'rl-request-2' },
    });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const body = (await limited.json()) as { error?: Record<string, unknown> };
    expect(body.error).toMatchObject({ code: 'RATE_LIMITED', requestId: 'rl-request-2' });

    const otherIdentity = await fetch(`http://127.0.0.1:${port}/not-a-route`, {
      headers: { 'x-union-id': 'union-b', 'x-request-id': 'rl-request-3' },
    });
    expect(otherIdentity.status).toBe(404);

    const metrics = await fetch(`http://127.0.0.1:${port}/metrics`);
    expect(metrics.status).toBe(200);
    const metricsText = await metrics.text();
    expect(metricsText).toContain('kb_rate_limited_total');
    expect(metricsText).toContain('route="rate_limited"');

    proc.kill('SIGTERM');
    await delay(500);
  }, 30_000);
});
