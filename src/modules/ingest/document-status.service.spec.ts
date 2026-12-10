import { describe, expect, it, vi } from 'vitest';

import type {
  DocumentStatus,
  DocumentStatusRepository,
  DocumentStatusView,
  DocumentTransitionPatch,
} from './document-status.repository';
import { DocumentStatusService } from './document-status.service';

function createService() {
  const transition = vi
    .fn<
      (
        documentId: string,
        from: readonly DocumentStatus[],
        to: DocumentStatus,
        patch?: DocumentTransitionPatch,
      ) => Promise<boolean>
    >()
    .mockResolvedValue(true);
  const findStatus = vi.fn().mockResolvedValue(null);
  const findKbOwnerPath = vi.fn().mockResolvedValue('/test/dept');
  const repository: DocumentStatusRepository = { transition, findStatus, findKbOwnerPath };
  const service = new DocumentStatusService(repository);
  return { service, transition, findStatus, findKbOwnerPath };
}

describe('DocumentStatusService', () => {
  it('starts processing from pending or failed and clears stale errors', async () => {
    const { service, transition } = createService();

    await service.beginProcessing('doc-1');

    expect(transition).toHaveBeenCalledWith('doc-1', ['pending', 'failed'], 'parsing', {
      progress: 10,
      errorCode: null,
      errorMessage: null,
    });
  });

  it('walks pending → parsing → chunking → embedding → completed', async () => {
    const { service, transition } = createService();

    await service.beginProcessing('doc-1');
    await service.markChunking('doc-1');
    await service.markEmbedding('doc-1');
    await service.markCompleted('doc-1');

    expect(transition.mock.calls.map(([, from, to, patch]) => [from, to, patch?.progress])).toEqual(
      [
        [['pending', 'failed'], 'parsing', 10],
        [['parsing'], 'chunking', 40],
        [['chunking'], 'embedding', 70],
        [['embedding'], 'completed', 100],
      ],
    );
  });

  it('rejects a transition the database refused', async () => {
    const { service, transition } = createService();
    transition.mockResolvedValue(false);

    await expect(service.markEmbedding('doc-1')).rejects.toThrowError(/cannot transition/);
  });

  it('records a failure code and truncates a long message', async () => {
    const { service, transition } = createService();

    await service.markFailed('doc-1', 'PARSE_FAILED', 'x'.repeat(600));

    expect(transition).toHaveBeenCalledWith(
      'doc-1',
      ['pending', 'parsing', 'chunking', 'embedding', 'failed'],
      'failed',
      { errorCode: 'PARSE_FAILED', errorMessage: 'x'.repeat(500) },
    );
  });

  it('returns the current status', async () => {
    const { service, findStatus } = createService();
    const view: DocumentStatusView = {
      id: 'doc-1',
      status: 'embedding',
      progress: 70,
      errorCode: null,
      errorMessage: null,
    };
    findStatus.mockResolvedValue(view);

    await expect(service.getStatus('doc-1')).resolves.toEqual(view);
  });
});
