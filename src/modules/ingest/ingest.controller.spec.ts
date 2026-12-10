import { Readable } from 'node:stream';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { UserAccess } from '../../modules/acl/acl.types';
import type { AdminAccessService } from '../admin/admin-access.service';
import type { AuthenticatedRequest } from '../auth/employee-auth.guard';
import { DocumentStatusService } from './document-status.service';
import { DocumentUploadService } from './document-upload.service';
import { DocumentValidationError } from './document-validation';
import { IngestController } from './ingest.controller';

const KB_ID = '00000000-0000-4000-8000-000000000001';
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000002';
const ACCESS: UserAccess = {
  employeeId: '00000000-0000-4000-8000-000000000003',
  unionId: 'union-1',
  name: 'Test',
  status: 'active',
  departments: [],
  directDepartments: [],
  groups: [],
  clearance: 0,
};

function createController() {
  const upload = vi.fn().mockResolvedValue({ documentId: DOCUMENT_ID, taskId: 'task-1' });
  const uploadService = { upload } as unknown as DocumentUploadService;
  const getStatus = vi.fn().mockResolvedValue(null);
  const getKbOwnerPath = vi.fn().mockResolvedValue('/test/dept');
  const statusService = { getStatus, getKbOwnerPath } as unknown as DocumentStatusService;
  const canManageKnowledgeBase = vi.fn().mockReturnValue(true);
  const adminAccess = { canManageKnowledgeBase } as unknown as AdminAccessService;
  const auditRecord = vi.fn().mockResolvedValue(undefined);
  return {
    controller: new IngestController(uploadService, statusService, adminAccess, {
      record: auditRecord,
    } as never),
    upload,
    getStatus,
    canManageKnowledgeBase,
    auditRecord,
  };
}

function request(body = 'pdf'): AuthenticatedRequest {
  const stream = Readable.from(Buffer.from(body)) as unknown as AuthenticatedRequest;
  stream.access = ACCESS;
  return stream;
}

const headers = {
  'content-type': 'application/octet-stream',
  'x-kb-id': KB_ID,
  'x-file-name': 'handbook.pdf',
  'x-file-type': 'pdf',
  'x-classification': '1',
};

describe('IngestController', () => {
  it('rejects non-octet-stream bodies with 415 before reading', async () => {
    const { controller, upload } = createController();

    await expect(
      controller.upload(request(), { ...headers, 'content-type': 'application/json' }),
    ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    expect(upload).not.toHaveBeenCalled();
  });

  it('rejects invalid classification, ACL ids and missing headers with 400', async () => {
    const { controller } = createController();

    await expect(
      controller.upload(request(), { ...headers, 'x-classification': '9' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.upload(request(), { ...headers, 'x-classification': '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.upload(request(), { ...headers, 'x-acl-group-ids': '["not-a-uuid"]' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.upload(request(), { ...headers, 'x-kb-id': '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a malformed percent-encoded header with 400', async () => {
    const { controller } = createController();

    await expect(
      controller.upload(request(), { ...headers, 'x-file-name': 'bad%' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an oversized content length with 413', async () => {
    const { controller, upload } = createController();

    await expect(
      controller.upload(request(), {
        ...headers,
        'content-length': String(50 * 1024 * 1024 + 1),
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(upload).not.toHaveBeenCalled();
  });

  it('rejects an empty body with 400', async () => {
    const { controller } = createController();

    await expect(controller.upload(request(''), headers)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('delegates a valid upload', async () => {
    const { controller, upload } = createController();

    await expect(controller.upload(request('pdf'), headers)).resolves.toEqual({
      documentId: DOCUMENT_ID,
      taskId: 'task-1',
    });
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        kbId: KB_ID,
        fileName: 'handbook.pdf',
        fileType: 'pdf',
        classification: 1,
      }),
      ACCESS,
    );
  });

  it('maps duplicate and unknown-KB errors to 409/404', async () => {
    const { controller, upload } = createController();
    upload.mockRejectedValueOnce(new DocumentValidationError('DUPLICATE', 'exists', DOCUMENT_ID));

    await expect(controller.upload(request(), headers)).rejects.toBeInstanceOf(ConflictException);

    upload.mockRejectedValueOnce(new DocumentValidationError('KB_NOT_FOUND', 'missing'));
    await expect(controller.upload(request(), headers)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates the status path id before querying', async () => {
    const { controller, getStatus } = createController();

    await expect(controller.status('not-a-uuid', request())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(getStatus).not.toHaveBeenCalled();

    await expect(controller.status(DOCUMENT_ID, request())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns status only to admins of the document KB', async () => {
    const { controller, getStatus, canManageKnowledgeBase, auditRecord } = createController();
    getStatus.mockResolvedValue({
      id: DOCUMENT_ID,
      status: 'completed',
      progress: 100,
      errorCode: null,
      errorMessage: null,
    });

    await expect(controller.status(DOCUMENT_ID, request())).resolves.toMatchObject({
      id: DOCUMENT_ID,
      status: 'completed',
    });
    expect(canManageKnowledgeBase).toHaveBeenCalledWith(ACCESS, '/test/dept');

    canManageKnowledgeBase.mockReturnValue(false);
    await expect(controller.status(DOCUMENT_ID, request())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'document.status',
        resourceId: DOCUMENT_ID,
        result: 'denied',
        reason: 'FORBIDDEN',
      }),
    );
  });
});
