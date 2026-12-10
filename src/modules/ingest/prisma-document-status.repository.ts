import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  DocumentStatus,
  DocumentStatusRepository,
  DocumentStatusView,
  DocumentTransitionPatch,
} from './document-status.repository';

@Injectable()
export class PrismaDocumentStatusRepository implements DocumentStatusRepository {
  constructor(private readonly prisma: PrismaService) {}

  async transition(
    documentId: string,
    from: readonly DocumentStatus[],
    to: DocumentStatus,
    patch: DocumentTransitionPatch = {},
  ): Promise<boolean> {
    const data: Prisma.DocumentUpdateManyMutationInput = { status: to };
    if (patch.progress !== undefined) {
      data.progress = patch.progress;
    }
    if (patch.errorCode !== undefined) {
      data.errorCode = patch.errorCode;
    }
    if (patch.errorMessage !== undefined) {
      data.errorMessage = patch.errorMessage;
    }

    const result = await this.prisma.document.updateMany({
      where: { id: documentId, status: { in: [...from] } },
      data,
    });
    return result.count === 1;
  }

  async findKbOwnerPath(documentId: string): Promise<string | null> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { kbId: true },
    });
    if (!document) {
      return null;
    }
    const knowledgeBase = await this.prisma.knowledgeBase.findUnique({
      where: { id: document.kbId },
      select: { ownerDeptId: true },
    });
    const department = knowledgeBase
      ? await this.prisma.department.findUnique({
          where: { id: knowledgeBase.ownerDeptId },
          select: { path: true },
        })
      : null;
    return department?.path ?? null;
  }

  async findStatus(documentId: string): Promise<DocumentStatusView | null> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        status: true,
        progress: true,
        errorCode: true,
        errorMessage: true,
      },
    });
    if (!document) {
      return null;
    }

    return {
      id: document.id,
      status: document.status as DocumentStatus,
      progress: document.progress,
      errorCode: document.errorCode,
      errorMessage: document.errorMessage,
    };
  }
}
