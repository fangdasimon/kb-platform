import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../src/config/app-config.module';
import { PrismaModule } from '../src/infrastructure/db/prisma.module';
import { PrismaService } from '../src/infrastructure/db/prisma.service';
import { DOCUMENT_STATUS_REPOSITORY } from '../src/modules/ingest/document-status.repository';
import { DocumentStatusService } from '../src/modules/ingest/document-status.service';
import { PrismaDocumentStatusRepository } from '../src/modules/ingest/prisma-document-status.repository';

describe('Document status machine', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: DocumentStatusService;
  let departmentId: string;
  let employeeId: string;
  let kbId: string;
  const documentIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule],
      providers: [
        DocumentStatusService,
        { provide: DOCUMENT_STATUS_REPOSITORY, useClass: PrismaDocumentStatusRepository },
      ],
    }).compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(DocumentStatusService);

    departmentId = randomUUID();
    employeeId = randomUUID();
    kbId = randomUUID();

    await prisma.department.create({
      data: {
        id: departmentId,
        parentId: null,
        path: `/test/${departmentId}`,
        name: 'T-019 Department',
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.employee.create({
      data: {
        id: employeeId,
        unionId: `union-${employeeId}`,
        name: 'T-019 User',
        status: 'active',
        employeeNo: `no-${employeeId}`,
        email: null,
        title: null,
        source: 'test',
        syncedAt: new Date(),
      },
    });
    await prisma.knowledgeBase.create({
      data: {
        id: kbId,
        name: `T-019 KB ${kbId}`,
        ownerDeptId: departmentId,
        defaultPermission: 'read',
        classification: 1,
        createdBy: employeeId,
      },
    });
  });

  afterAll(async () => {
    for (const id of documentIds) {
      await prisma.document.delete({ where: { id } }).catch(() => undefined);
    }
    if (kbId) {
      await prisma.knowledgeBase.delete({ where: { id: kbId } }).catch(() => undefined);
    }
    if (employeeId) {
      await prisma.employee.delete({ where: { id: employeeId } }).catch(() => undefined);
    }
    if (departmentId) {
      await prisma.department.delete({ where: { id: departmentId } }).catch(() => undefined);
    }
    await moduleRef.close();
  });

  it('moves a document through the happy path and rejects late transitions', async () => {
    const documentId = await createDocument();
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'pending',
      progress: 0,
    });

    await service.beginProcessing(documentId);
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'parsing',
      progress: 10,
    });

    await service.markChunking(documentId);
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'chunking',
      progress: 40,
    });

    await service.markEmbedding(documentId);
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'embedding',
      progress: 70,
    });

    await service.markCompleted(documentId);
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'completed',
      progress: 100,
    });

    await expect(service.markChunking(documentId)).rejects.toThrowError(/cannot transition/);
  });

  it('records a failure and allows a retry to restart parsing', async () => {
    const documentId = await createDocument();
    await service.beginProcessing(documentId);

    await service.markFailed(documentId, 'PARSE_FAILED', 'docreader returned an error');
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'failed',
      progress: 10,
      errorCode: 'PARSE_FAILED',
      errorMessage: 'docreader returned an error',
    });

    await service.beginProcessing(documentId);
    expect(await service.getStatus(documentId)).toMatchObject({
      status: 'parsing',
      progress: 10,
      errorCode: null,
      errorMessage: null,
    });
  });

  it('rejects out-of-order transitions without changing the status', async () => {
    const documentId = await createDocument();

    await expect(service.markEmbedding(documentId)).rejects.toThrowError(/cannot transition/);
    expect(await service.getStatus(documentId)).toMatchObject({ status: 'pending', progress: 0 });
  });

  async function createDocument(): Promise<string> {
    const id = randomUUID();
    documentIds.push(id);
    await prisma.document.create({
      data: {
        id,
        kbId,
        title: 'T-019 document',
        sourceUri: `test/${id}`,
        classification: 1,
        aclGroupIds: [],
        derivedFrom: [],
      },
    });
    return id;
  }
});
