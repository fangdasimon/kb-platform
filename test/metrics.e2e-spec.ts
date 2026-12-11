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

function waitForExit(
  child: ChildProcessWithoutNullStreams,
  timeoutMs: number,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (child.exitCode !== null) {
    return delay(10).then(() => ({ code: child.exitCode, signal: child.signalCode }));
  }

  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);

    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolveExit({ code, signal });
    });
  });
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

describe('metrics endpoint', () => {
  let child: ChildProcessWithoutNullStreams | undefined;

  afterEach(() => {
    if (child !== undefined && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  });

  it('serves Prometheus golden signals for real requests', async () => {
    const port = await getFreePort();
    const proc = spawnService(process.cwd(), {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      LOG_LEVEL: 'info',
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
    });
    child = proc;
    const getStderr = collect(proc.stderr);

    await waitForHealth(port, getStderr);
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.ok).toBe(true);

    const response = await fetch(`http://127.0.0.1:${port}/metrics`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    const text = await response.text();

    expect(text).toMatch(
      /kb_http_requests_total\{[^}]*method="GET"[^}]*route="\/health"[^}]*status_class="2xx"[^}]*\}/,
    );
    expect(text).toContain('kb_http_request_duration_seconds_bucket');
    expect(text).toContain('kb_process_resident_memory_bytes');
    expect(text).not.toContain('requestId');
    expect(text).not.toContain('unionId');

    proc.kill('SIGTERM');
    const result = await waitForExit(proc, PROCESS_TIMEOUT_MS);
    expect(result.signal).toBe('SIGTERM');
  });
});
