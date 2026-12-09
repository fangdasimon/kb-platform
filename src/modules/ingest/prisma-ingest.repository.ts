import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  CreateDocumentWithChunksInput,
  ExistingIngestDocument,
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
      select: { id: true, title: true, sourceUri: true },
    });
  }

  async createDocumentWithChunks(input: CreateDocumentWithChunksInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.document.create({
        data: {
          id: input.document.id,
          kbId: input.document.kbId,
          title: input.document.title,
          sourceUri: input.document.sourceUri,
          classification: input.document.classification,
          aclGroupIds: input.document.aclGroupIds,
          derivedFrom: [],
          contentMd5: input.document.contentMd5,
          sizeBytes: input.document.sizeBytes,
          pageCount: input.document.pageCount,
          status: 'completed',
          progress: 100,
        },
      });

      await this.insertChunks(
        tx,
        input.document.id,
        input.document.kbId,
        input.document.aclGroupIds,
        input.document.classification,
        input.chunks,
      );
    });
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
    tx: {
      chunk: {
        createMany: (args: {
          data: Array<{
            id: string;
            docId: string;
            kbId: string;
            parentId: string | null;
            chunkIndex: number;
            content: string;
            aclGroupIds: string[];
            classification: number;
          }>;
        }) => Promise<unknown>;
      };
    },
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
