import { describe, expect, it } from 'vitest';

import { sanitizeRedirect } from './redirect';

describe('sanitizeRedirect', () => {
  const origin = 'http://localhost:3000';

  it('accepts internal paths with query and hash', () => {
    expect(sanitizeRedirect('/kbs?x=1#top', origin)).toBe('/kbs?x=1#top');
  });

  it('rejects absolute URLs, protocol-relative paths, backslashes and login', () => {
    expect(sanitizeRedirect('https://evil.test/', origin)).toBe('/');
    expect(sanitizeRedirect('//evil.test/', origin)).toBe('/');
    expect(sanitizeRedirect('/\\evil.test', origin)).toBe('/');
    expect(sanitizeRedirect('/login', origin)).toBe('/');
    expect(sanitizeRedirect('/login?x=1', origin)).toBe('/');
    expect(sanitizeRedirect('/login/', origin)).toBe('/');
  });

  it('rejects non-string and non-path values', () => {
    expect(sanitizeRedirect(undefined, origin)).toBe('/');
    expect(sanitizeRedirect('kbs', origin)).toBe('/');
  });
});
