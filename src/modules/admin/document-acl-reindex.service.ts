import { Inject, Injectable, Logger } from '@nestjs/common';

import { MetricsService } from '../../common/metrics/metrics.service';
import { DocumentAclError } from './document-acl.errors';
import {
  DOCUMENT_ACL_REINDEX_REPOSITORY,
  type DocumentAclReindexRepository,
} from './document-acl-reindex.repository';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AclReindexTrigger = 'ingest' | 'ingest_failed' | 'command';

export interface AclReindexResult {
  documentId?: string;
  kbId?: string;
  documents: number;
  chunks: number;
  embeddings: number;
}

/**
 * Rebuilds the ACL copies that retrieval reads from the document rows. This is
 * the reconciliation path for a stalled propagation or a partial ingest, and
 * the operator escape hatch when a copy is suspected to be stale.
 */
@Injectable()
export class DocumentAclReindexService {
  private readonly logger = new Logger(DocumentAclReindexService.name);

  constructor(
    @Inject(DOCUMENT_ACL_REINDEX_REPOSITORY)
    private readonly repository: DocumentAclReindexRepository,
    private readonly metrics: MetricsService,
  ) {}

  async reindexDocument(
    documentId: string,
    trigger: AclReindexTrigger = 'command',
  ): Promise<AclReindexResult> {
    const id = assertUuid(documentId, 'documentId');
    try {
      const document = await this.repository.findDocument(id);
      if (!document) {
        throw new DocumentAclError('DOCUMENT_NOT_FOUND', `document not found: ${id}`);
      }

      const counts = await this.repository.reindexDocument(id);
      this.metrics.recordAclReindex(trigger, 'ok');
      this.logger.log({
        event: 'document_acl_reindexed',
        trigger,
        documentId: id,
        kbId: document.kbId,
        chunks: counts.chunks,
        embeddings: counts.embeddings,
      });
      return { documentId: id, documents: 1, ...counts };
    } catch (error) {
      this.metrics.recordAclReindex(trigger, 'error');
      throw error;
    }
  }

  async reindexKnowledgeBase(
    kbId: string,
    trigger: AclReindexTrigger = 'command',
  ): Promise<AclReindexResult> {
    const id = assertUuid(kbId, 'kbId');
    try {
      const knowledgeBase = await this.repository.findKnowledgeBase(id);
      if (!knowledgeBase) {
        throw new DocumentAclError('KB_NOT_FOUND', `knowledge base not found: ${id}`);
      }

      const counts = await this.repository.reindexKnowledgeBase(id);
      this.metrics.recordAclReindex(trigger, 'ok');
      this.logger.log({
        event: 'knowledge_base_acl_reindexed',
        trigger,
        kbId: id,
        documents: counts.documents,
        chunks: counts.chunks,
        embeddings: counts.embeddings,
      });
      return { kbId: id, ...counts };
    } catch (error) {
      this.metrics.recordAclReindex(trigger, 'error');
      throw error;
    }
  }
}

function assertUuid(value: string, field: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new DocumentAclError('INVALID_INPUT', `${field} must be a UUID`);
  }
  return value.toLowerCase();
}
