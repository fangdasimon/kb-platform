import { describe, expect, it, vi } from 'vitest';

import { createSecurityHeadersMiddleware } from './security-headers.middleware';

function createResponse() {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader: (name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    },
  };
}

describe('security headers middleware', () => {
  it('sets the browser hardening headers on every response', () => {
    const response = createResponse();
    const next = vi.fn();

    createSecurityHeadersMiddleware()({}, response, next);

    expect(next).toHaveBeenCalledTimes(1);
    const csp = response.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['permissions-policy']).toContain('camera=()');
  });
});
