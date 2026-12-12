import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type {
  CreateKnowledgeBaseInput,
  DepartmentRef,
  KbAdminRepository,
  KnowledgeBaseRow,
  UpdateKnowledgeBaseInput,
} from './kb-admin.repository';

@Injectable()
export class PrismaKbAdminRepository implements KbAdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findDepartment(departmentId: string): Promise<DepartmentRef | null> {
    return this.prisma.department.findUnique({
      where: { id: departmentId },
      select: { id: true, path: true, name: true },
    });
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

  async create(input: CreateKnowledgeBaseInput): Promise<KnowledgeBaseRow> {
    const row = await this.prisma.knowledgeBase.create({
      data: {
        name: input.name,
        ownerDeptId: input.ownerDeptId,
        defaultPermission: input.defaultPermission,
        classification: input.classification,
        aclGroupIds: input.aclGroupIds,
        createdBy: input.createdBy,
      },
    });
    return this.toRow(row);
  }

  async update(
    knowledgeBaseId: string,
    input: UpdateKnowledgeBaseInput,
  ): Promise<KnowledgeBaseRow> {
    const row = await this.prisma.knowledgeBase.update({
      where: { id: knowledgeBaseId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.ownerDeptId !== undefined ? { ownerDeptId: input.ownerDeptId } : {}),
        ...(input.defaultPermission !== undefined
          ? { defaultPermission: input.defaultPermission }
          : {}),
        ...(input.classification !== undefined ? { classification: input.classification } : {}),
        ...(input.aclGroupIds !== undefined ? { aclGroupIds: input.aclGroupIds } : {}),
      },
    });
    return this.toRow(row);
  }

  async findById(knowledgeBaseId: string): Promise<KnowledgeBaseRow | null> {
    const row = await this.prisma.knowledgeBase.findUnique({ where: { id: knowledgeBaseId } });
    return row ? this.toRow(row) : null;
  }

  async list(ownerDeptId?: string): Promise<KnowledgeBaseRow[]> {
    const rows = await this.prisma.knowledgeBase.findMany({
      where: ownerDeptId ? { ownerDeptId } : {},
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(rows.map((row) => this.toRow(row)));
  }

  async listManaged(directDepartmentPaths: string[]): Promise<KnowledgeBaseRow[]> {
    if (directDepartmentPaths.length === 0) {
      return [];
    }
    const departments = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM departments
      WHERE EXISTS (
        SELECT 1 FROM unnest(${directDepartmentPaths}::text[]) AS prefix
        WHERE departments.path = prefix OR departments.path LIKE prefix || '/%'
      )
    `;
    if (departments.length === 0) {
      return [];
    }
    const rows = await this.prisma.knowledgeBase.findMany({
      where: { ownerDeptId: { in: departments.map((department) => department.id) } },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(rows.map((row) => this.toRow(row)));
  }

  private async toRow(row: {
    id: string;
    name: string;
    ownerDeptId: string;
    defaultPermission: string;
    classification: number;
    aclGroupIds: string[];
    createdAt: Date;
    updatedAt: Date;
  }): Promise<KnowledgeBaseRow> {
    const department = await this.prisma.department.findUnique({
      where: { id: row.ownerDeptId },
      select: { path: true },
    });
    return {
      id: row.id,
      name: row.name,
      ownerDeptId: row.ownerDeptId,
      ownerDeptPath: department?.path ?? '',
      defaultPermission: row.defaultPermission,
      classification: row.classification,
      aclGroupIds: row.aclGroupIds,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
