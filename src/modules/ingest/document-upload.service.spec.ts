import { describe, expect, it, vi } from 'vitest';

import type { IngestQueueService } from '../../infrastructure/queue/ingest-queue.service';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import type { UserAccess } from '../acl/acl.types';
import { DocumentUploadService } from './document-upload.service';
import type { IngestRepository, PendingDocumentInput } from './ingest.repository';

const ACTOR: UserAccess = {
  employeeId: 'employee-1',
  unionId: 'union-1',
  name: 'Test User',
  status: 'active',
  departments: [],
  directDepartments: [],
  groups: [],
  clearance: 0,
};

function createService() {
  const upload = vi.fn().mockResolvedValue(undefined);
  const removeObject = vi.fn().mockResolvedValue(undefined);
  const storage = { upload, delete: removeObject } as unknown as ObjectStorage;

  const findByKbAndMd5 = vi.fn().mockResolvedValue(null);
  const findKnowledgeBase = vi.fn().mockResolvedValue({
    id: 'kb-1',
    classification: 2,
    aclGroupIds: [],
    ownerDeptId: '00000000-0000-4000-8000-0000000000d1',
    ownerDeptPath: '/test/dept',
  });
  const findAclGroupIds = vi.fn().mockResolvedValue([]);
  const findDeptSubtreeGroup = vi.fn().mockResolvedValue('00000000-0000-4000-8000-0000000000d2');
  const createPendingDocument = vi.fn<(input: PendingDocumentInput) => Promise<void>>();
  createPendingDocument.mockResolvedValue(undefined);
  const deleteDocument = vi.fn().mockResolvedValue(undefined);
  const repository = {
    findByKbAndMd5,
    findKnowledgeBase,
    findAclGroupIds,
    findDeptSubtreeGroup,
    createPendingDocument,
    deleteDocument,
  } as unknown as IngestRepository;

  const enqueueDocument = vi.fn().mockResolvedValue({ taskId: 'task-1' });
  const queue = { enqueueDocument } as unknown as IngestQueueService;

  const adminAccess = { canManageKnowledgeBase: () => true };
  const auditRecord = vi.fn().mockResolvedValue(undefined);
  const service = new DocumentUploadService(
    storage,
    repository,
    queue,
    adminAccess as never,
    { record: auditRecord } as never,
  );
  return {
    service,
    upload,
    removeObject,
    findByKbAndMd5,
    findKnowledgeBase,
    createPendingDocument,
    deleteDocument,
    enqueueDocument,
    auditRecord,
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

    const result = await service.upload(input, ACTOR);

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
    findByKbAndMd5.mockResolvedValue({ id: 'existing' });

    await expect(service.upload(input, ACTOR)).rejects.toMatchObject({
      code: 'DUPLICATE',
      documentId: 'existing',
    });
    expect(upload).not.toHaveBeenCalled();
    expect(enqueueDocument).not.toHaveBeenCalled();
  });

  it('rejects an oversized buffer before touching storage', async () => {
    const { service, upload, findKnowledgeBase } = createService();

    await expect(
      service.upload({ ...input, buffer: Buffer.alloc(50 * 1024 * 1024 + 1) }, ACTOR),
    ).rejects.toMatchObject({ code: 'TOO_LARGE' });
    expect(upload).not.toHaveBeenCalled();
    expect(findKnowledgeBase).not.toHaveBeenCalled();
  });

  it('rejects an unknown knowledge base before uploading', async () => {
    const { service, upload, findKnowledgeBase } = createService();
    findKnowledgeBase.mockResolvedValue(null);

    await expect(service.upload(input, ACTOR)).rejects.toMatchObject({ code: 'KB_NOT_FOUND' });
    expect(upload).not.toHaveBeenCalled();
  });

  it('removes the object and pending row when enqueueing fails', async () => {
    const { service, removeObject, deleteDocument, enqueueDocument } = createService();
    enqueueDocument.mockRejectedValue(new Error('redis down'));

    await expect(service.upload(input, ACTOR)).rejects.toThrowError(/redis down/);
    expect(removeObject).toHaveBeenCalledTimes(1);
    expect(deleteDocument).toHaveBeenCalledTimes(1);
  });

  it('maps a unique-index race to DUPLICATE and cleans up the upload', async () => {
    const { service, removeObject, createPendingDocument, findByKbAndMd5 } = createService();
    createPendingDocument.mockRejectedValue({
      code: 'P2002',
      meta: { target: ['kb_id', 'content_md5'] },
    });
    findByKbAndMd5.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'raced' });

    await expect(service.upload(input, ACTOR)).rejects.toMatchObject({
      code: 'DUPLICATE',
      documentId: 'raced',
    });
    expect(removeObject).toHaveBeenCalledTimes(1);
  });
});
