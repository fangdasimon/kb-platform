import { extname } from 'node:path';

import { Inject, Injectable } from '@nestjs/common';

import { MetricsService } from '../../common/metrics/metrics.service';
import {
  DOCUMENT_PARSER,
  type DocumentParser,
} from '../../infrastructure/parser/document-parser.port';
import {
  type IngestJobContext,
  type IngestJobProcessor,
  PermanentJobError,
} from '../../infrastructure/queue/ingest-worker';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../infrastructure/storage/object-storage.port';
import { chunkMarkdownParentChild } from './chunker/parent-child-chunker';
import type { DocumentErrorCode } from './document-status.repository';
import { DocumentStatusService } from './document-status.service';
import { assertPageLimit, parsePageCount } from './document-validation';
import { EmbeddingIndexerService } from './embedding-indexer.service';
import { INGEST_REPOSITORY, type IngestRepository, type NewChunkRow } from './ingest.repository';

@Injectable()
export class DocumentIngestProcessor implements IngestJobProcessor {
  constructor(
    @Inject(INGEST_REPOSITORY) private readonly repository: IngestRepository,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(DOCUMENT_PARSER) private readonly parser: DocumentParser,
    private readonly status: DocumentStatusService,
    private readonly indexer: EmbeddingIndexerService,
    private readonly metrics: MetricsService,
  ) {}

  async process({ documentId }: IngestJobContext): Promise<void> {
    const document = await this.repository.findForProcessing(documentId);
    if (!document) {
      this.metrics.recordIngest('failed');
      throw new PermanentJobError(`document ${documentId} not found`, 'UNKNOWN');
    }

    try {
      await this.status.beginProcessing(documentId);
    } catch (error) {
      await this.fail(documentId, 'UNKNOWN', error);
      throw new PermanentJobError(`document ${documentId} cannot start processing`);
    }

    let stage: DocumentErrorCode = 'STORAGE_FAILED';

    try {
      const buffer = await this.storage.download(document.sourceUri);
      stage = 'PARSE_FAILED';
      const fileName = document.sourceUri.split('/').pop() ?? 'document';
      const parsed = await this.parser.parse({
        buffer,
        fileName,
        fileType: extname(fileName).replace('.', '').toLowerCase() || 'txt',
        requestId: documentId,
      });

      if (parsed.markdown.trim().length === 0) {
        await this.fail(documentId, 'PARSE_FAILED', new Error('parsed document is empty'));
        throw new PermanentJobError(
          `document ${documentId} parsed to empty markdown`,
          'PARSE_FAILED',
        );
      }

      const pageCount = parsePageCount(parsed.metadata);
      try {
        assertPageLimit(pageCount);
      } catch (error) {
        await this.fail(documentId, 'TOO_MANY_PAGES', error);
        throw new PermanentJobError(
          `document ${documentId} exceeds the page limit`,
          'TOO_MANY_PAGES',
        );
      }

      await this.repository.updatePageCount(documentId, pageCount);

      stage = 'CHUNK_FAILED';
      await this.status.markChunking(documentId);

      const rows: NewChunkRow[] = [];
      for (const parent of chunkMarkdownParentChild(parsed.markdown)) {
        const parentIndex = rows.length;
        rows.push({ content: parent.content, parentIndex: null });
        for (const child of parent.children) {
          rows.push({ content: child.content, parentIndex });
        }
      }
      if (rows.length === 0) {
        throw new Error('parsed document produced no chunks');
      }
      await this.repository.replaceChunks(
        documentId,
        document.kbId,
        document.aclGroupIds,
        document.classification,
        rows,
      );

      stage = 'EMBEDDING_FAILED';
      await this.status.markEmbedding(documentId);
      await this.indexer.indexDocument(documentId);

      stage = 'INDEX_FAILED';
      await this.status.markCompleted(documentId);
      this.metrics.recordIngest('completed');
    } catch (error) {
      if (!(error instanceof PermanentJobError)) {
        await this.fail(documentId, stage, error);
      }
      throw error;
    }
  }

  private async fail(documentId: string, code: DocumentErrorCode, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    this.metrics.recordIngest('failed');
    await this.status.markFailed(documentId, code, message).catch(() => undefined);
  }
}
