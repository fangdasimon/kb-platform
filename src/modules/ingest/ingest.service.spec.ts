import { describe, expect, it, vi } from 'vitest';

import type { DocumentParser } from '../../infrastructure/parser/document-parser.port';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import { DocumentValidationError } from './document-validation';
import type { CreateDocumentWithChunksInput, IngestRepository } from './ingest.repository';
import { IngestService } from './ingest.service';

function createService(markdown = 'hello world', metadata: Record<string, string> = {}) {
  const upload = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  const parse = vi.fn().mockResolvedValue({
    markdown,
    imageCount: 0,
    metadata,
  });
  const createDocumentWithChunks = vi.fn().mockResolvedValue(undefined);
  const findByKbAndMd5 = vi.fn().mockResolvedValue(null);

  const storage = { upload, delete: remove } as unknown as ObjectStorage;
  const parser = { parse } as unknown as DocumentParser;
  const repository = { createDocumentWithChunks, findByKbAndMd5 } as unknown as IngestRepository;
  const service = new IngestService(storage, parser, repository);

  return { service, upload, remove, parse, createDocumentWithChunks, findByKbAndMd5 };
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
    const { service, upload, parse, createDocumentWithChunks } = createService('a'.repeat(600), {
      page_count: '1',
    });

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
    expect(persisted?.document.contentMd5).toMatch(/^[0-9a-f]{32}$/);
    expect(persisted?.document.sizeBytes).toBe(3n);
    expect(persisted?.document.pageCount).toBe(1);
    expect(result.chunkCount).toBe(2);
    expect(result.documentId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects a duplicate document before uploading', async () => {
    const { service, upload, parse, findByKbAndMd5 } = createService();
    findByKbAndMd5.mockResolvedValue({
      id: 'existing-doc',
      title: 'Existing',
      sourceUri: 'documents/existing/sample.pdf',
    });

    await expect(service.ingest(input)).rejects.toMatchObject({
      code: 'DUPLICATE',
      documentId: 'existing-doc',
    });
    expect(upload).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
  });

  it('rejects an oversized buffer before uploading', async () => {
    const { service, upload, parse, createDocumentWithChunks } = createService();

    await expect(
      service.ingest({ ...input, buffer: Buffer.alloc(50 * 1024 * 1024 + 1) }),
    ).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(upload).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
    expect(createDocumentWithChunks).not.toHaveBeenCalled();
  });

  it('accepts a buffer exactly at the 50MB limit', async () => {
    const { service, upload } = createService();

    await expect(
      service.ingest({ ...input, buffer: Buffer.alloc(50 * 1024 * 1024) }),
    ).resolves.toMatchObject({ chunkCount: 1 });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('rejects a document beyond the page limit after parsing and removes the upload', async () => {
    const { service, createDocumentWithChunks, remove } = createService('content', {
      page_count: '301',
    });

    await expect(service.ingest(input)).rejects.toMatchObject({ code: 'TOO_MANY_PAGES' });
    expect(createDocumentWithChunks).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('maps a unique-index race to a duplicate error', async () => {
    const { service, createDocumentWithChunks, findByKbAndMd5 } = createService();
    createDocumentWithChunks.mockRejectedValue({
      code: 'P2002',
      meta: { target: ['kb_id', 'content_md5'] },
    });
    findByKbAndMd5.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'raced-doc',
      title: 'Raced',
      sourceUri: 'documents/raced/sample.pdf',
    });

    await expect(service.ingest(input)).rejects.toMatchObject({
      name: DocumentValidationError.name,
      code: 'DUPLICATE',
      documentId: 'raced-doc',
    });
  });

  it('rethrows a unique violation that is not the dedupe index', async () => {
    const { service, createDocumentWithChunks } = createService();
    const error = { code: 'P2002', meta: { target: ['email'] } };
    createDocumentWithChunks.mockRejectedValue(error);

    await expect(service.ingest(input)).rejects.toBe(error);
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
