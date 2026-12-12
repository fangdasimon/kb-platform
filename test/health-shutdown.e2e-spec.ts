import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, describe, expect, it } from 'vitest';

const PROCESS_TIMEOUT_MS = 10_000;

interface ExitResult {
  code: number | null;
  signal: NodeJS.Signals | null;
}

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
): Promise<ExitResult> {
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

function serviceEnv(port: number): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(port),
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
  };
}

describe('service lifecycle', () => {
  let child: ChildProcessWithoutNullStreams | undefined;

  afterEach(() => {
    if (child !== undefined && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  });

  it('serves /health and exits within 10s on SIGTERM', async () => {
    const port = await getFreePort();
    const proc = spawnService(process.cwd(), serviceEnv(port));
    child = proc;
    const getStdout = collect(proc.stdout);
    const getStderr = collect(proc.stderr);

    const response = await waitForHealth(port, getStderr);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ status: 'ok' });
    expect(body).toEqual(expect.objectContaining({ uptimeSeconds: expect.any(Number) }));

    const startedAt = Date.now();
    proc.kill('SIGTERM');
    const result = await waitForExit(proc, PROCESS_TIMEOUT_MS);
    const elapsedMs = Date.now() - startedAt;

    // Nest closes the app, then re-raises SIGTERM so the exit status reflects the signal.
    expect(result.signal, getStderr()).toBe('SIGTERM');
    expect(result.code).toBeNull();
    expect(getStdout()).toContain('Shutdown complete');
    expect(elapsedMs).toBeLessThan(PROCESS_TIMEOUT_MS);
  });

  it('serves the admin SPA shell and deep links from /ui', async () => {
    const port = await getFreePort();
    const proc = spawnService(process.cwd(), serviceEnv(port));
    child = proc;
    const getStderr = collect(proc.stderr);

    await waitForHealth(port, getStderr);

    const root = await fetch(`http://127.0.0.1:${port}/`, { redirect: 'manual' });
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/ui/');

    const shell = await fetch(`http://127.0.0.1:${port}/ui/`);
    expect(shell.status).toBe(200);
    const shellHtml = await shell.text();
    expect(shellHtml).toContain('id="app"');

    const assets = [
      ...new Set(
        [...shellHtml.matchAll(/(?:src|href)="(\/ui\/assets\/[^"]+)"/g)].map((match) => match[1]),
      ),
    ];
    expect(assets.length).toBeGreaterThan(0);
    for (const asset of assets) {
      const response = await fetch(`http://127.0.0.1:${port}${asset}`);
      expect(response.status, asset).toBe(200);
      expect(response.headers.get('content-type'), asset).not.toContain('text/html');
    }

    const deepLink = await fetch(`http://127.0.0.1:${port}/ui/kbs`);
    expect(deepLink.status).toBe(200);
    expect(await deepLink.text()).toContain('id="app"');

    const head = await fetch(`http://127.0.0.1:${port}/ui/kbs`, { method: 'HEAD' });
    expect(head.status).toBe(200);

    const dottedRoute = await fetch(`http://127.0.0.1:${port}/ui/foo.bar`);
    expect(dottedRoute.status).toBe(200);
    expect(await dottedRoute.text()).toContain('id="app"');

    // The SPA fallback must not shadow API routes.
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get('content-type')).toContain('application/json');

    const admin = await fetch(`http://127.0.0.1:${port}/admin/kbs`);
    expect(admin.status).toBe(401);
    expect(admin.headers.get('content-type')).toContain('application/json');
  });

  it('fails fast and names the missing field when NODE_ENV is absent', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'kb-platform-env-'));
    try {
      const proc = spawnService(cwd, {
        PATH: process.env.PATH,
        PORT: '3100',
      });
      child = proc;
      const getStderr = collect(proc.stderr);

      const result = await waitForExit(proc, PROCESS_TIMEOUT_MS);

      expect(result.code).toBe(1);
      expect(result.signal).toBeNull();
      expect(getStderr()).toContain('NODE_ENV');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
