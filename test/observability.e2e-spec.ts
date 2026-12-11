import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, describe, expect, it } from 'vitest';

const PROCESS_TIMEOUT_MS = 15_000;
const REQUEST_ID_HEADER = 'x-request-id';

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

async function waitForHealth(port: number, getStderr: () => string): Promise<Response> {
  const deadline = Date.now() + PROCESS_TIMEOUT_MS;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        return response;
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

function jsonLines(output: string): Array<Record<string, unknown>> {
  return output
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
}

describe('request observability', () => {
  let child: ChildProcessWithoutNullStreams | undefined;

  afterEach(() => {
    if (child !== undefined && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  });

  it('echoes and logs one request id across the HTTP path, including the error envelope', async () => {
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
    });
    child = proc;
    const getStdout = collect(proc.stdout);
    const getStderr = collect(proc.stderr);

    const health = await waitForHealth(port, getStderr);
    expect(health.headers.get(REQUEST_ID_HEADER)).toMatch(/^[0-9a-f-]{36}$/);

    const healthRequestId = 'e2e-health-request-1';
    const healthWithId = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { [REQUEST_ID_HEADER]: healthRequestId },
    });
    expect(healthWithId.ok).toBe(true);
    expect(healthWithId.headers.get(REQUEST_ID_HEADER)).toBe(healthRequestId);

    const missingRequestId = 'e2e-missing-request-1';
    const missing = await fetch(
      `http://127.0.0.1:${port}/missing-route?question=top-secret-question`,
      { headers: { [REQUEST_ID_HEADER]: missingRequestId } },
    );
    expect(missing.status).toBe(404);
    const body = (await missing.json()) as { error?: Record<string, unknown> };
    expect(body.error).toMatchObject({ code: 'NOT_FOUND', requestId: missingRequestId });
    expect(missing.headers.get(REQUEST_ID_HEADER)).toBe(missingRequestId);

    proc.kill('SIGTERM');
    await waitForExit(proc, PROCESS_TIMEOUT_MS);

    const stdout = getStdout();
    const entries = jsonLines(stdout);

    const completed = entries.find(
      (entry) => entry.event === 'http_request_completed' && entry.requestId === missingRequestId,
    );
    expect(completed).toMatchObject({
      entryPoint: 'http',
      method: 'GET',
      path: '/missing-route',
      status: 404,
    });

    const failed = entries.find(
      (entry) => entry.event === 'http_request_failed' && entry.requestId === missingRequestId,
    );
    expect(failed).toMatchObject({ status: 404, path: '/missing-route' });

    const healthCompleted = entries.find(
      (entry) => entry.event === 'http_request_completed' && entry.requestId === healthRequestId,
    );
    expect(healthCompleted).toMatchObject({ path: '/health', status: 200 });

    expect(stdout).not.toContain('top-secret-question');
  });
});
