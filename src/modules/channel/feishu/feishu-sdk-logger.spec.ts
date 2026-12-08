import { describe, expect, it, vi } from 'vitest';

import { SafeFeishuSdkLogger } from './feishu-sdk-logger';

describe('SafeFeishuSdkLogger', () => {
  it('never forwards secret or message content from SDK log arguments', () => {
    const sink = {
      error: vi.fn(),
      warn: vi.fn(),
      log: vi.fn(),
      debug: vi.fn(),
      verbose: vi.fn(),
    };
    const logger = new SafeFeishuSdkLogger(sink);
    const secret = 'app-secret-value';
    const content = '{"text":"private message"}';

    logger.error('Request failed', { config: { data: { app_secret: secret } } }, content);

    const output = JSON.stringify(sink.error.mock.calls);
    expect(output).not.toContain(secret);
    expect(output).not.toContain('private message');
    expect(output).toContain('details redacted');
  });
});
