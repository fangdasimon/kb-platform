import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  AdminReferenceRepository,
  DocumentPage,
  ListAclGroupsInput,
  ListDocumentsInput,
  ReferenceAclGroup,
  ReferenceDepartment,
  ReferenceKnowledgeBase,
} from './admin-reference.repository';

@Injectable()
export class PrismaAdminReferenceRepository implements AdminReferenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listDepartments(departmentPaths: string[] | null): Promise<ReferenceDepartment[]> {
    if (departmentPaths === null) {
      return this.prisma.$queryRaw<ReferenceDepartment[]>`
        SELECT id, parent_id AS "parentId", name, path
        FROM departments
        ORDER BY path
      `;
    }
    if (departmentPaths.length === 0) {
      return [];
    }
    return this.prisma.$queryRaw<ReferenceDepartment[]>`
      SELECT id, parent_id AS "parentId", name, path
      FROM departments
      WHERE EXISTS (
        SELECT 1 FROM unnest(${departmentPaths}::text[]) AS prefix
        WHERE departments.path = prefix OR departments.path LIKE prefix || '/%'
      )
      ORDER BY path
    `;
  }

  async listAclGroups(input: ListAclGroupsInput): Promise<ReferenceAclGroup[]> {
    const groups = await this.prisma.aclGroup.findMany({
      where: {
        ...(input.type ? { type: input.type } : {}),
        ...(input.query ? { name: { contains: input.query, mode: 'insensitive' } } : {}),
      },
      select: { id: true, name: true, type: true, classification: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: input.limit,
    });
    return groups;
  }

  async findKnowledgeBase(kbId: string): Promise<ReferenceKnowledgeBase | null> {
    const knowledgeBase = await this.prisma.knowledgeBase.findUnique({
      where: { id: kbId },
      select: { id: true, ownerDeptId: true },
    });
    if (!knowledgeBase) {
      return null;
    }
    const department = await this.prisma.department.findUnique({
      where: { id: knowledgeBase.ownerDeptId },
      select: { path: true },
    });
    return { id: knowledgeBase.id, ownerDeptPath: department?.path ?? '' };
  }

  async listDocuments(input: ListDocumentsInput): Promise<DocumentPage> {
    const rows = await this.prisma.document.findMany({
      where: {
        kbId: input.kbId,
        ...(input.status ? { status: input.status } : {}),
        ...(input.classification !== undefined ? { classification: input.classification } : {}),
      },
      select: {
        id: true,
        title: true,
        status: true,
        progress: true,
        classification: true,
        aclGroupIds: true,
        errorCode: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > input.limit;
    const page = hasMore ? rows.slice(0, input.limit) : rows;
    return {
      rows: page,
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
    };
  }
}
