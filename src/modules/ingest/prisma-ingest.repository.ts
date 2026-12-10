import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  ExistingIngestDocument,
  IngestKnowledgeBase,
  IngestRepository,
  NewChunkRow,
  PendingDocumentInput,
  ProcessingDocument,
} from './ingest.repository';

@Injectable()
export class PrismaIngestRepository implements IngestRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKbAndMd5(kbId: string, contentMd5: string): Promise<ExistingIngestDocument | null> {
    return this.prisma.document.findFirst({
      where: { kbId, contentMd5 },
      select: { id: true },
    });
  }

  async findKnowledgeBase(kbId: string): Promise<IngestKnowledgeBase | null> {
    const row = await this.prisma.knowledgeBase.findUnique({
      where: { id: kbId },
      select: {
        id: true,
        classification: true,
        aclGroupIds: true,
        ownerDeptId: true,
      },
    });
    if (!row) {
      return null;
    }
    const department = await this.prisma.department.findUnique({
      where: { id: row.ownerDeptId },
      select: { path: true },
    });
    return {
      id: row.id,
      classification: row.classification,
      aclGroupIds: row.aclGroupIds,
      ownerDeptId: row.ownerDeptId,
      ownerDeptPath: department?.path ?? '',
    };
  }

  async findAclGroupIds(groupIds: string[]): Promise<string[]> {
    if (groupIds.length === 0) {
      return [];
    }
    const rows = await this.prisma.aclGroup.findMany({
      where: { id: { in: groupIds } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async findDeptSubtreeGroup(departmentId: string): Promise<string | null> {
    const row = await this.prisma.aclGroup.findFirst({
      where: { type: 'dept_subtree', refId: departmentId },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async createPendingDocument(input: PendingDocumentInput): Promise<void> {
    await this.prisma.document.create({
      data: {
        id: input.id,
        kbId: input.kbId,
        title: input.title,
        sourceUri: input.sourceUri,
        classification: input.classification,
        aclGroupIds: input.aclGroupIds,
        derivedFrom: [],
        contentMd5: input.contentMd5,
        sizeBytes: input.sizeBytes,
        pageCount: null,
        status: 'pending',
        progress: 0,
      },
    });
  }

  async deleteDocument(documentId: string): Promise<void> {
    await this.prisma.document.delete({ where: { id: documentId } }).catch(() => undefined);
  }

  async findForProcessing(documentId: string): Promise<ProcessingDocument | null> {
    return this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        kbId: true,
        title: true,
        sourceUri: true,
        classification: true,
        aclGroupIds: true,
      },
    });
  }

  async updatePageCount(documentId: string, pageCount: number | null): Promise<void> {
    await this.prisma.document.update({
      where: { id: documentId },
      data: { pageCount },
    });
  }

  async replaceChunks(
    documentId: string,
    kbId: string,
    aclGroupIds: string[],
    classification: number,
    chunks: NewChunkRow[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.chunk.deleteMany({ where: { docId: documentId } });
      await this.insertChunks(tx, documentId, kbId, aclGroupIds, classification, chunks);
    });
  }

  private async insertChunks(
    tx: Prisma.TransactionClient,
    documentId: string,
    kbId: string,
    aclGroupIds: string[],
    classification: number,
    rows: NewChunkRow[],
  ): Promise<void> {
    const prepared = rows.map((row) => ({ ...row, id: randomUUID() }));
    const parentIds = new Map<number, string>();
    for (const [index, row] of prepared.entries()) {
      if (row.parentIndex === null) {
        parentIds.set(index, row.id);
      }
    }

    await tx.chunk.createMany({
      data: prepared.flatMap((row, index) =>
        row.parentIndex === null
          ? [
              {
                id: row.id,
                docId: documentId,
                kbId,
                parentId: null,
                chunkIndex: index,
                content: row.content,
                aclGroupIds,
                classification,
              },
            ]
          : [],
      ),
    });

    await tx.chunk.createMany({
      data: prepared.flatMap((row, index) => {
        if (row.parentIndex === null) {
          return [];
        }
        const parentId = parentIds.get(row.parentIndex);
        if (!parentId) {
          throw new Error(`chunk row ${index} references a missing parent`);
        }
        return [
          {
            id: row.id,
            docId: documentId,
            kbId,
            parentId,
            chunkIndex: index,
            content: row.content,
            aclGroupIds,
            classification,
          },
        ];
      }),
    });
  }
}
