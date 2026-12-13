import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiFetch, ApiError, setUnauthorizedHandler } from './client';

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});

describe('apiFetch unauthorized handling', () => {
  it('notifies the app when the server session is gone', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'expired' } }), {
          status: 401,
        }),
      ),
    );

    await expect(apiFetch('/admin/kbs')).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does not sign the user out for a CSRF or permission error', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'CSRF_INVALID', message: 'bad token' } }), {
          status: 403,
        }),
      ),
    );

    await expect(apiFetch('/admin/kbs', { method: 'POST' })).rejects.toMatchObject({
      status: 403,
      code: 'CSRF_INVALID',
    });
    expect(handler).not.toHaveBeenCalled();
  });
});
