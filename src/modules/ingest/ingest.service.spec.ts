import { describe, expect, it, vi } from 'vitest';

import type { DocumentParser } from '../../infrastructure/parser/document-parser.port';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import type { CreateDocumentWithChunksInput, IngestRepository } from './ingest.repository';
import { IngestService } from './ingest.service';

function createService(markdown = 'hello world') {
  const upload = vi.fn().mockResolvedValue(undefined);
  const parse = vi.fn().mockResolvedValue({
    markdown,
    imageCount: 0,
    metadata: {},
  });
  const createDocumentWithChunks = vi.fn().mockResolvedValue(undefined);

  const storage = { upload } as unknown as ObjectStorage;
  const parser = { parse } as unknown as DocumentParser;
  const repository = { createDocumentWithChunks } as unknown as IngestRepository;
  const service = new IngestService(storage, parser, repository);

  return { service, upload, parse, createDocumentWithChunks };
}

const input = {
  kbId: 'kb-1',
  title: 'Sample',
  fileName: 'sample.pdf',
  fileType: 'pdf',
  buffer: Buffer.from('pdf'),
  classification: 1,
  aclGroupIds: [],
};

describe('IngestService', () => {
  it('uploads, parses, chunks, and persists a document', async () => {
    const { service, upload, parse, createDocumentWithChunks } = createService('a'.repeat(600));

    const result = await service.ingest(input);

    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[0]).toMatch(/^documents\/[0-9a-f-]+\/sample\.pdf$/);
    expect(parse).toHaveBeenCalledWith(
      expect.objectContaining({ fileName: 'sample.pdf', fileType: 'pdf' }),
    );
    expect(createDocumentWithChunks).toHaveBeenCalledTimes(1);
    const persisted = createDocumentWithChunks.mock.calls[0]?.[0] as
      CreateDocumentWithChunksInput | undefined;
    expect(persisted?.chunks).toEqual([
      { content: 'a'.repeat(600), parentIndex: null },
      { content: 'a'.repeat(384), parentIndex: 0 },
      { content: 'a'.repeat(216), parentIndex: 0 },
    ]);
    expect(result.chunkCount).toBe(2);
    expect(result.documentId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects an empty parsed document before writing', async () => {
    const { service, createDocumentWithChunks } = createService('   ');

    await expect(service.ingest(input)).rejects.toThrowError(/empty/);
    expect(createDocumentWithChunks).not.toHaveBeenCalled();
  });

  it('does not persist when parsing fails', async () => {
    const { service, parse, createDocumentWithChunks } = createService();
    parse.mockRejectedValue(new Error('parse failed'));

    await expect(service.ingest(input)).rejects.toThrowError(/parse failed/);
    expect(createDocumentWithChunks).not.toHaveBeenCalled();
  });

  it('rejects an invalid classification before uploading', async () => {
    const { service, upload } = createService();

    await expect(service.ingest({ ...input, classification: 3 })).rejects.toThrowError(
      /classification/,
    );
    expect(upload).not.toHaveBeenCalled();
  });
});
