import { describe, expect, it, vi } from 'vitest';

import type { MetricsService } from '../../common/metrics/metrics.service';
import type { DocumentParser } from '../../infrastructure/parser/document-parser.port';
import { PermanentJobError } from '../../infrastructure/queue/ingest-worker';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import type { DocumentAclReindexService } from '../admin/document-acl-reindex.service';
import { DocumentIngestProcessor } from './document-ingest.processor';
import type { DocumentStatusService } from './document-status.service';
import type { EmbeddingIndexerService } from './embedding-indexer.service';
import type { IngestRepository, ProcessingDocument } from './ingest.repository';

const document: ProcessingDocument = {
  id: 'doc-1',
  kbId: 'kb-1',
  title: '制度',
  sourceUri: 'documents/doc-1/handbook.pdf',
  classification: 1,
  aclGroupIds: [],
};

function createProcessor(
  overrides: {
    parsed?: Partial<{ markdown: string; metadata: Record<string, string> }>;
    parseError?: Error;
    missingDocument?: boolean;
    beginProcessingError?: Error;
  } = {},
) {
  const findForProcessing = overrides.missingDocument
    ? vi.fn().mockResolvedValue(null)
    : vi.fn().mockResolvedValue(document);
  const replaceChunks = vi.fn().mockResolvedValue(undefined);
  const updatePageCount = vi.fn().mockResolvedValue(undefined);
  const repository = {
    findForProcessing,
    replaceChunks,
    updatePageCount,
  } as unknown as IngestRepository;

  const download = vi.fn().mockResolvedValue(Buffer.from('pdf'));
  const storage = { download } as unknown as ObjectStorage;

  const parse = overrides.parseError
    ? vi.fn().mockRejectedValue(overrides.parseError)
    : vi.fn().mockResolvedValue({
        markdown: overrides.parsed?.markdown ?? '# 员工手册\n年假五天。',
        imageCount: 0,
        metadata: overrides.parsed?.metadata ?? { page_count: '1' },
      });
  const parser = { parse } as unknown as DocumentParser;

  const beginProcessing = overrides.beginProcessingError
    ? vi.fn().mockRejectedValue(overrides.beginProcessingError)
    : vi.fn().mockResolvedValue(undefined);
  const markChunking = vi.fn().mockResolvedValue(undefined);
  const markEmbedding = vi.fn().mockResolvedValue(undefined);
  const markCompleted = vi.fn().mockResolvedValue(undefined);
  const markFailed = vi.fn().mockResolvedValue(undefined);
  const status = {
    beginProcessing,
    markChunking,
    markEmbedding,
    markCompleted,
    markFailed,
  } as unknown as DocumentStatusService;

  const indexDocument = vi.fn().mockResolvedValue({ indexed: 1, batches: 1 });
  const indexer = { indexDocument } as unknown as EmbeddingIndexerService;

  const recordIngest = vi.fn();
  const metrics = { recordIngest } as unknown as MetricsService;

  const reindexDocument = vi.fn().mockResolvedValue({ documents: 1, chunks: 0, embeddings: 0 });
  const aclReindex = { reindexDocument } as unknown as DocumentAclReindexService;

  const processor = new DocumentIngestProcessor(
    repository,
    storage,
    parser,
    status,
    indexer,
    metrics,
    aclReindex,
  );
  return {
    processor,
    beginProcessing,
    markChunking,
    markEmbedding,
    markCompleted,
    markFailed,
    indexDocument,
    replaceChunks,
    updatePageCount,
    recordIngest,
    reindexDocument,
  };
}

const context = { documentId: 'doc-1', taskId: 'task-1', attempt: 1 };

describe('DocumentIngestProcessor', () => {
  it('runs parse → chunk → embed → complete and replaces chunks', async () => {
    const {
      processor,
      beginProcessing,
      markChunking,
      markEmbedding,
      markCompleted,
      indexDocument,
      replaceChunks,
      updatePageCount,
      recordIngest,
      reindexDocument,
    } = createProcessor();

    await processor.process(context);

    expect(beginProcessing).toHaveBeenCalledWith('doc-1');
    expect(markChunking).toHaveBeenCalledWith('doc-1');
    expect(markEmbedding).toHaveBeenCalledWith('doc-1');
    expect(markCompleted).toHaveBeenCalledWith('doc-1');
    expect(updatePageCount).toHaveBeenCalledWith('doc-1', 1);
    expect(replaceChunks).toHaveBeenCalledWith(
      'doc-1',
      'kb-1',
      [],
      1,
      expect.arrayContaining([expect.objectContaining({ parentIndex: null })]),
    );
    expect(indexDocument).toHaveBeenCalledWith('doc-1');
    expect(reindexDocument).toHaveBeenCalledWith('doc-1', 'ingest');
    expect(recordIngest).toHaveBeenCalledWith('completed');
  });

  it('fails permanently when the page limit is exceeded', async () => {
    const { processor, markFailed, indexDocument, reindexDocument } = createProcessor({
      parsed: { metadata: { page_count: '301' } },
    });

    await expect(processor.process(context)).rejects.toBeInstanceOf(PermanentJobError);
    expect(markFailed).toHaveBeenCalledWith(
      'doc-1',
      'TOO_MANY_PAGES',
      expect.stringMatching(/page limit/),
    );
    expect(indexDocument).not.toHaveBeenCalled();
    expect(reindexDocument).toHaveBeenCalledWith('doc-1', 'ingest_failed');
  });

  it('marks parsing failures for retry and rethrows', async () => {
    const { processor, markFailed, reindexDocument } = createProcessor({
      parseError: new Error('docreader down'),
    });

    const error = await processor.process(context).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PermanentJobError);
    expect((error as Error).message).toMatch(/docreader down/);
    expect(markFailed).toHaveBeenCalledWith('doc-1', 'PARSE_FAILED', 'docreader down');
    expect(reindexDocument).toHaveBeenCalledWith('doc-1', 'ingest_failed');
  });

  it('reconciles ACL copies when processing cannot start', async () => {
    const { processor, markFailed, reindexDocument } = createProcessor({
      beginProcessingError: new Error('already completed'),
    });

    await expect(processor.process(context)).rejects.toBeInstanceOf(PermanentJobError);
    expect(markFailed).toHaveBeenCalledWith('doc-1', 'UNKNOWN', 'already completed');
    expect(reindexDocument).toHaveBeenCalledWith('doc-1', 'ingest_failed');
  });

  it('fails permanently for an unknown document', async () => {
    const { processor, beginProcessing, reindexDocument } = createProcessor({
      missingDocument: true,
    });

    await expect(processor.process(context)).rejects.toBeInstanceOf(PermanentJobError);
    expect(beginProcessing).not.toHaveBeenCalled();
    expect(reindexDocument).not.toHaveBeenCalled();
  });
});
