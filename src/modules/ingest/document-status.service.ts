import { Inject, Injectable } from '@nestjs/common';

import {
  DOCUMENT_STATUS_REPOSITORY,
  type DocumentErrorCode,
  type DocumentStatus,
  type DocumentStatusRepository,
  type DocumentStatusView,
  type DocumentTransitionPatch,
} from './document-status.repository';

const MAX_ERROR_MESSAGE_LENGTH = 500;

const IN_PROGRESS_STATUSES: readonly DocumentStatus[] = [
  'pending',
  'parsing',
  'chunking',
  'embedding',
  'failed',
];

@Injectable()
export class DocumentStatusService {
  constructor(
    @Inject(DOCUMENT_STATUS_REPOSITORY)
    private readonly repository: DocumentStatusRepository,
  ) {}

  /** Starts a new attempt; a failed document may be retried. */
  async beginProcessing(documentId: string): Promise<void> {
    await this.transition(documentId, ['pending', 'failed'], 'parsing', {
      progress: 10,
      errorCode: null,
      errorMessage: null,
    });
  }

  async markChunking(documentId: string): Promise<void> {
    await this.transition(documentId, ['parsing'], 'chunking', {
      progress: 40,
      errorCode: null,
      errorMessage: null,
    });
  }

  async markEmbedding(documentId: string): Promise<void> {
    await this.transition(documentId, ['chunking'], 'embedding', {
      progress: 70,
      errorCode: null,
      errorMessage: null,
    });
  }

  async markCompleted(documentId: string): Promise<void> {
    await this.transition(documentId, ['embedding'], 'completed', {
      progress: 100,
      errorCode: null,
      errorMessage: null,
    });
  }

  async markFailed(
    documentId: string,
    errorCode: DocumentErrorCode,
    errorMessage?: string,
  ): Promise<void> {
    await this.transition(documentId, IN_PROGRESS_STATUSES, 'failed', {
      errorCode,
      errorMessage: errorMessage ? errorMessage.slice(0, MAX_ERROR_MESSAGE_LENGTH) : null,
    });
  }

  getStatus(documentId: string): Promise<DocumentStatusView | null> {
    return this.repository.findStatus(documentId);
  }

  getKbOwnerPath(documentId: string): Promise<string | null> {
    return this.repository.findKbOwnerPath(documentId);
  }

  private async transition(
    documentId: string,
    from: readonly DocumentStatus[],
    to: DocumentStatus,
    patch: DocumentTransitionPatch,
  ): Promise<void> {
    const changed = await this.repository.transition(documentId, from, to, patch);
    if (!changed) {
      throw new Error(`document ${documentId} cannot transition to ${to}`);
    }
  }
}
