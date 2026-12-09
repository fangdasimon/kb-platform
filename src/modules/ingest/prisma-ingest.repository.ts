import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { CreateDocumentWithChunksInput, IngestRepository } from './ingest.repository';

@Injectable()
export class PrismaIngestRepository implements IngestRepository {
  constructor(private readonly prisma: PrismaService) {}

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
          status: 'completed',
        },
      });

      await tx.chunk.createMany({
        data: input.chunkContents.map((content, chunkIndex) => ({
          docId: input.document.id,
          kbId: input.document.kbId,
          chunkIndex,
          content,
          aclGroupIds: input.document.aclGroupIds,
          classification: input.document.classification,
        })),
      });
    });
  }
}
