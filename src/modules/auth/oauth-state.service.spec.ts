import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { OAuthStateService } from './oauth-state.service';
import type { OAuthStateStore } from './oauth-state.store';

describe('OAuthStateService', () => {
  it('issues a one-time random state and consumes it', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const store = {
      save,
      consume: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    } as unknown as OAuthStateStore;
    const service = new OAuthStateService(store, {
      feishuOAuthStateTtlSeconds: 300,
    } as unknown as AppConfigService);

    const state = await service.issue();
    expect(state).toMatch(/^[0-9a-f]{64}$/);
    expect(save).toHaveBeenCalledWith(state, 300);
    await expect(service.consume(state)).resolves.toBe(true);
    await expect(service.consume(state)).resolves.toBe(false);
  });
});
