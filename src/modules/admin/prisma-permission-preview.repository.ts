import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { PermissionPreviewRepository, PreviewDocument } from './permission-preview.repository';

@Injectable()
export class PrismaPermissionPreviewRepository implements PermissionPreviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findDocument(documentId: string): Promise<PreviewDocument | null> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        kbId: true,
        title: true,
        classification: true,
        aclGroupIds: true,
      },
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

    return {
      id: document.id,
      kbId: document.kbId,
      title: document.title,
      classification: document.classification,
      aclGroupIds: document.aclGroupIds,
      ownerDeptPath: department?.path ?? '',
    };
  }
}
