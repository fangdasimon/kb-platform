import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { OrgSyncRunner } from './org-sync.runner';
import type { OrgSyncService } from './org-sync.service';

const config = {
  orgSyncEnabled: true,
  orgSyncIntervalMs: 60_000,
  orgFullSyncIntervalMs: 300_000,
} as unknown as AppConfigService;

function createSync() {
  return {
    incrementalSync: vi.fn().mockResolvedValue({
      mode: 'incremental',
      source: 'hr-mock',
      revision: 1,
      employees: 0,
      removed: 0,
      groups: 0,
    }),
    reconcile: vi.fn().mockResolvedValue({
      source: 'hr-mock',
      revision: 1,
      drifted: false,
      drifts: [],
      repaired: false,
    }),
  };
}

describe('OrgSyncRunner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reconciles at startup, then runs incremental jobs on the fast interval', async () => {
    const sync = createSync();
    const runner = new OrgSyncRunner(config, sync as unknown as OrgSyncService);

    runner.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.reconcile).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync.incrementalSync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(240_000);
    expect(sync.reconcile).toHaveBeenCalledTimes(2);

    await runner.onApplicationShutdown();
  });

  it('does nothing when organisation sync is disabled', async () => {
    const sync = createSync();
    const runner = new OrgSyncRunner(
      { ...config, orgSyncEnabled: false } as unknown as AppConfigService,
      sync as unknown as OrgSyncService,
    );

    runner.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(300_000);

    expect(sync.reconcile).not.toHaveBeenCalled();
    expect(sync.incrementalSync).not.toHaveBeenCalled();
    await runner.onApplicationShutdown();
  });

  it('does not start a second run while the previous one is still running', async () => {
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sync = createSync();
    sync.incrementalSync.mockImplementationOnce(async () => {
      await pending;
      return {
        mode: 'incremental' as const,
        source: 'hr-mock',
        revision: 1,
        employees: 0,
        removed: 0,
        groups: 0,
      };
    });
    const runner = new OrgSyncRunner(config, sync as unknown as OrgSyncService);

    runner.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync.incrementalSync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(sync.incrementalSync).toHaveBeenCalledTimes(1);

    release();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync.incrementalSync).toHaveBeenCalledTimes(2);

    await runner.onApplicationShutdown();
  });
});
