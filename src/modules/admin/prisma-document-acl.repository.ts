import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { DocumentAclRepository, DocumentAclRow } from './document-acl.repository';

@Injectable()
export class PrismaDocumentAclRepository implements DocumentAclRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findDocument(documentId: string): Promise<DocumentAclRow | null> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        kbId: true,
        title: true,
        classification: true,
        aclGroupIds: true,
        updatedAt: true,
      },
    });
    if (!document) {
      return null;
    }

    const knowledgeBase = await this.prisma.knowledgeBase.findUnique({
      where: { id: document.kbId },
      select: { ownerDeptId: true, aclGroupIds: true },
    });
    if (!knowledgeBase) {
      return null;
    }
    const department = await this.prisma.department.findUnique({
      where: { id: knowledgeBase.ownerDeptId },
      select: { path: true },
    });

    return {
      id: document.id,
      kbId: document.kbId,
      title: document.title,
      classification: document.classification,
      aclGroupIds: document.aclGroupIds,
      ownerDeptId: knowledgeBase.ownerDeptId,
      ownerDeptPath: department?.path ?? '',
      kbAclGroupIds: knowledgeBase.aclGroupIds,
      updatedAt: document.updatedAt,
    };
  }

  async findGroupIds(groupIds: string[]): Promise<string[]> {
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

  /**
   * Retrieval filters embeddings and parent chunks by their own acl_group_ids,
   * so an ACL edit that only touched documents would keep leaking the old
   * groups until a reingest. Both copies move in the same transaction.
   */
  async updateAcl(documentId: string, aclGroupIds: string[]): Promise<{ updatedAt: Date }> {
    const [document] = await this.prisma.$transaction([
      this.prisma.document.update({
        where: { id: documentId },
        data: { aclGroupIds },
        select: { updatedAt: true },
      }),
      this.prisma.$executeRaw`
        UPDATE chunks
        SET acl_group_ids = ${aclGroupIds}::uuid[]
        WHERE doc_id = ${documentId}::uuid
      `,
      this.prisma.$executeRaw`
        UPDATE embeddings e
        SET acl_group_ids = ${aclGroupIds}::uuid[]
        FROM chunks c
        WHERE c.id = e.chunk_id
          AND c.doc_id = ${documentId}::uuid
      `,
    ]);
    return { updatedAt: document.updatedAt };
  }
}
