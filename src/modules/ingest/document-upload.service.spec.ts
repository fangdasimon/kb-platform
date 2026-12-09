import { describe, expect, it, vi } from 'vitest';

import type { IngestQueueService } from '../../infrastructure/queue/ingest-queue.service';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import { DocumentUploadService } from './document-upload.service';
import type { IngestRepository, PendingDocumentInput } from './ingest.repository';

function createService() {
  const upload = vi.fn().mockResolvedValue(undefined);
  const removeObject = vi.fn().mockResolvedValue(undefined);
  const storage = { upload, delete: removeObject } as unknown as ObjectStorage;

  const findByKbAndMd5 = vi.fn().mockResolvedValue(null);
  const knowledgeBaseExists = vi.fn().mockResolvedValue(true);
  const createPendingDocument = vi.fn<(input: PendingDocumentInput) => Promise<void>>();
  createPendingDocument.mockResolvedValue(undefined);
  const deleteDocument = vi.fn().mockResolvedValue(undefined);
  const repository = {
    findByKbAndMd5,
    knowledgeBaseExists,
    createPendingDocument,
    deleteDocument,
  } as unknown as IngestRepository;

  const enqueueDocument = vi.fn().mockResolvedValue({ taskId: 'task-1' });
  const queue = { enqueueDocument } as unknown as IngestQueueService;

  const service = new DocumentUploadService(storage, repository, queue);
  return {
    service,
    upload,
    removeObject,
    findByKbAndMd5,
    knowledgeBaseExists,
    createPendingDocument,
    deleteDocument,
    enqueueDocument,
  };
}

const input = {
  kbId: '00000000-0000-4000-8000-000000000001',
  fileName: 'handbook.pdf',
  fileType: 'pdf',
  buffer: Buffer.from('pdf-content'),
  classification: 1,
  aclGroupIds: [],
};

describe('DocumentUploadService', () => {
  it('stores a pending document and enqueues an ingest job', async () => {
    const { service, upload, createPendingDocument, enqueueDocument } = createService();

    const result = await service.upload(input);

    expect(result).toEqual({ documentId: expect.any(String), taskId: 'task-1' });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[0]).toMatch(/^documents\/[0-9a-f-]+\/handbook\.pdf$/);
    expect(createPendingDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        kbId: input.kbId,
        title: 'handbook.pdf',
        classification: 1,
        sizeBytes: BigInt(input.buffer.length),
        contentMd5: expect.stringMatching(/^[0-9a-f]{32}$/),
      }),
    );
    expect(enqueueDocument).toHaveBeenCalledWith(result.documentId);
  });

  it('rejects a duplicate before uploading', async () => {
    const { service, upload, enqueueDocument, findByKbAndMd5 } = createService();
    findByKbAndMd5.mockResolvedValue({ id: 'existing', title: 'x', sourceUri: 'x' });

    await expect(service.upload(input)).rejects.toMatchObject({
      code: 'DUPLICATE',
      documentId: 'existing',
    });
    expect(upload).not.toHaveBeenCalled();
    expect(enqueueDocument).not.toHaveBeenCalled();
  });

  it('rejects an oversized buffer before touching storage', async () => {
    const { service, upload, knowledgeBaseExists } = createService();

    await expect(
      service.upload({ ...input, buffer: Buffer.alloc(50 * 1024 * 1024 + 1) }),
    ).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(upload).not.toHaveBeenCalled();
    expect(knowledgeBaseExists).not.toHaveBeenCalled();
  });

  it('rejects an unknown knowledge base before uploading', async () => {
    const { service, upload, knowledgeBaseExists } = createService();
    knowledgeBaseExists.mockResolvedValue(false);

    await expect(service.upload(input)).rejects.toMatchObject({ code: 'KB_NOT_FOUND' });
    expect(upload).not.toHaveBeenCalled();
  });

  it('removes the object and pending row when enqueueing fails', async () => {
    const { service, removeObject, deleteDocument, enqueueDocument } = createService();
    enqueueDocument.mockRejectedValue(new Error('redis down'));

    await expect(service.upload(input)).rejects.toThrowError(/redis down/);
    expect(removeObject).toHaveBeenCalledTimes(1);
    expect(deleteDocument).toHaveBeenCalledTimes(1);
  });

  it('maps a unique-index race to DUPLICATE and cleans up the upload', async () => {
    const { service, removeObject, createPendingDocument, findByKbAndMd5 } = createService();
    createPendingDocument.mockRejectedValue({
      code: 'P2002',
      meta: { target: ['kb_id', 'content_md5'] },
    });
    findByKbAndMd5.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'raced',
      title: 'x',
      sourceUri: 'x',
    });

    await expect(service.upload(input)).rejects.toMatchObject({
      code: 'DUPLICATE',
      documentId: 'raced',
    });
    expect(removeObject).toHaveBeenCalledTimes(1);
  });
});
