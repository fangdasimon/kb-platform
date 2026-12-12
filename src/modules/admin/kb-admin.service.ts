import { Inject, Injectable } from '@nestjs/common';

import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { AdminAccessService } from './admin-access.service';
import { KbAdminError } from './kb-admin.errors';
import {
  KB_ADMIN_REPOSITORY,
  type KbAdminRepository,
  type KnowledgeBaseRow,
} from './kb-admin.repository';

const DEFAULT_PERMISSIONS = new Set(['read', 'write', 'manage']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface KnowledgeBaseDto {
  id: string;
  name: string;
  ownerDeptId: string;
  ownerDeptPath: string;
  defaultPermission: string;
  classification: number;
  aclGroupIds: string[];
  /** dept_subtree(owner) plus aclGroupIds; what new documents inherit. */
  effectiveAclGroupIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateKnowledgeBaseDto {
  name: string;
  ownerDeptId: string;
  defaultPermission: string;
  classification: number;
  aclGroupIds?: string[];
}

export interface UpdateKnowledgeBaseDto {
  name?: string;
  ownerDeptId?: string;
  defaultPermission?: string;
  classification?: number;
  aclGroupIds?: string[];
}

@Injectable()
export class KbAdminService {
  constructor(
    @Inject(KB_ADMIN_REPOSITORY) private readonly repository: KbAdminRepository,
    private readonly adminAccess: AdminAccessService,
    private readonly audit: AuditService,
  ) {}

  async create(actor: UserAccess, input: CreateKnowledgeBaseDto): Promise<KnowledgeBaseDto> {
    const name = assertName(input.name);
    const ownerDeptId = assertUuid(input.ownerDeptId, 'ownerDeptId');
    const defaultPermission = assertPermission(input.defaultPermission);
    const classification = assertClassification(input.classification);

    const department = await this.repository.findDepartment(ownerDeptId);
    if (!department) {
      // Do not let a non-platform admin distinguish "no such department" from
      // "not your department".
      if (!this.adminAccess.isPlatformAdmin(actor)) {
        await this.deny(actor, null);
      }
      throw new KbAdminError('DEPT_NOT_FOUND', `department not found: ${ownerDeptId}`);
    }
    await this.adminAccess.assertCanManageKnowledgeBase(actor, department.path);
    await this.assertDeptAclConfigured(department.id);

    const aclGroupIds = await this.assertGroups(input.aclGroupIds ?? []);
    const row = await this.repository.create({
      name,
      ownerDeptId,
      defaultPermission,
      classification,
      aclGroupIds,
      createdBy: actor.employeeId,
    });
    await this.audit.record({
      actorId: actor.employeeId,
      action: 'kb.create',
      resourceType: 'knowledge_base',
      resourceId: row.id,
      result: 'allowed',
    });
    return this.toDto(row);
  }

  async update(
    actor: UserAccess,
    knowledgeBaseId: string,
    input: UpdateKnowledgeBaseDto,
  ): Promise<KnowledgeBaseDto> {
    const current = await this.repository.findById(knowledgeBaseId);
    if (!current) {
      throw new KbAdminError('KB_NOT_FOUND', `knowledge base not found: ${knowledgeBaseId}`);
    }
    await this.adminAccess.assertCanManageKnowledgeBase(actor, current.ownerDeptPath);
    await this.assertDeptAclConfigured(current.ownerDeptId);

    const normalized: UpdateKnowledgeBaseDto = {};
    if (input.name !== undefined) {
      normalized.name = assertName(input.name);
    }
    if (input.defaultPermission !== undefined) {
      normalized.defaultPermission = assertPermission(input.defaultPermission);
    }
    if (input.classification !== undefined) {
      normalized.classification = assertClassification(input.classification);
    }
    if (input.aclGroupIds !== undefined) {
      normalized.aclGroupIds = await this.assertGroups(input.aclGroupIds);
    }
    if (input.ownerDeptId !== undefined) {
      const ownerDeptId = assertUuid(input.ownerDeptId, 'ownerDeptId');
      const department = await this.repository.findDepartment(ownerDeptId);
      if (!department) {
        if (!this.adminAccess.isPlatformAdmin(actor)) {
          await this.deny(actor, knowledgeBaseId);
        }
        throw new KbAdminError('DEPT_NOT_FOUND', `department not found: ${ownerDeptId}`);
      }
      await this.adminAccess.assertCanManageKnowledgeBase(actor, department.path);
      await this.assertDeptAclConfigured(ownerDeptId);
      normalized.ownerDeptId = ownerDeptId;
    }

    const row = await this.repository.update(knowledgeBaseId, normalized);
    await this.audit.record({
      actorId: actor.employeeId,
      action: 'kb.update',
      resourceType: 'knowledge_base',
      resourceId: row.id,
      result: 'allowed',
    });
    return this.toDto(row);
  }

  async get(actor: UserAccess, knowledgeBaseId: string): Promise<KnowledgeBaseDto> {
    const row = await this.repository.findById(knowledgeBaseId);
    if (!row) {
      throw new KbAdminError('KB_NOT_FOUND', `knowledge base not found: ${knowledgeBaseId}`);
    }
    await this.adminAccess.assertCanManageKnowledgeBase(actor, row.ownerDeptPath);
    return this.toDto(row);
  }

  async list(actor: UserAccess, ownerDeptId?: string, scope?: string): Promise<KnowledgeBaseDto[]> {
    if (scope !== undefined && scope !== 'managed') {
      throw new KbAdminError('INVALID_INPUT', 'scope must be managed');
    }
    if (scope === 'managed') {
      if (ownerDeptId) {
        throw new KbAdminError(
          'INVALID_INPUT',
          'scope=managed cannot be combined with ownerDeptId',
        );
      }
      const rows = this.adminAccess.isPlatformAdmin(actor)
        ? await this.repository.list()
        : this.adminAccess.isKnowledgeAdmin(actor)
          ? await this.repository.listManaged(
              actor.directDepartments.map((department) => department.path),
            )
          : await this.deny(actor, null);
      return Promise.all(rows.map((row) => this.toDto(row)));
    }
    if (ownerDeptId) {
      const department = await this.repository.findDepartment(ownerDeptId);
      if (!department) {
        throw new KbAdminError('DEPT_NOT_FOUND', `department not found: ${ownerDeptId}`);
      }
      await this.adminAccess.assertCanManageKnowledgeBase(actor, department.path);
    } else if (!this.adminAccess.isPlatformAdmin(actor)) {
      await this.deny(actor, null);
    }

    const rows = await this.repository.list(ownerDeptId);
    return Promise.all(rows.map((row) => this.toDto(row)));
  }

  private async deny(actor: UserAccess, resourceId: string | null): Promise<never> {
    await this.audit.record({
      actorId: actor.employeeId,
      action: 'admin.denied',
      resourceType: 'knowledge_base',
      resourceId,
      result: 'denied',
      reason: 'FORBIDDEN',
    });
    throw new KbAdminError('FORBIDDEN', 'not allowed to manage this knowledge base');
  }

  private async assertDeptAclConfigured(departmentId: string): Promise<void> {
    const subtreeGroupId = await this.repository.findDeptSubtreeGroup(departmentId);
    if (!subtreeGroupId) {
      throw new KbAdminError(
        'KB_ACL_NOT_CONFIGURED',
        `owner department ${departmentId} has no dept_subtree ACL group; run org sync`,
      );
    }
  }

  private async assertGroups(groupIds: string[]): Promise<string[]> {
    const unique = [...new Set(groupIds)];
    for (const groupId of unique) {
      assertUuid(groupId, 'aclGroupIds');
    }
    if (unique.length === 0) {
      return [];
    }

    const existing = new Set(await this.repository.findGroupIds(unique));
    const missing = unique.filter((groupId) => !existing.has(groupId));
    if (missing.length > 0) {
      throw new KbAdminError('GROUP_NOT_FOUND', `ACL group not found: ${missing.join(',')}`);
    }
    return unique;
  }

  private async toDto(row: KnowledgeBaseRow): Promise<KnowledgeBaseDto> {
    const subtreeGroupId = await this.repository.findDeptSubtreeGroup(row.ownerDeptId);
    if (!subtreeGroupId) {
      throw new KbAdminError(
        'KB_ACL_NOT_CONFIGURED',
        `owner department ${row.ownerDeptId} has no dept_subtree ACL group; run org sync`,
      );
    }
    const effectiveAclGroupIds = [
      subtreeGroupId,
      ...row.aclGroupIds.filter((groupId) => groupId !== subtreeGroupId),
    ];
    return {
      id: row.id,
      name: row.name,
      ownerDeptId: row.ownerDeptId,
      ownerDeptPath: row.ownerDeptPath,
      defaultPermission: row.defaultPermission,
      classification: row.classification,
      aclGroupIds: row.aclGroupIds,
      effectiveAclGroupIds,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

function assertName(name: string): string {
  const normalized = name.trim();
  if (normalized.length === 0 || normalized.length > 120) {
    throw new KbAdminError('INVALID_INPUT', 'name must be 1..120 characters');
  }
  return normalized;
}

function assertUuid(value: string, field: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new KbAdminError('INVALID_INPUT', `${field} must be a UUID`);
  }
  return value;
}

function assertPermission(value: string): string {
  if (!DEFAULT_PERMISSIONS.has(value)) {
    throw new KbAdminError('INVALID_INPUT', 'defaultPermission must be read, write or manage');
  }
  return value;
}

function assertClassification(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 2) {
    throw new KbAdminError('INVALID_INPUT', 'classification must be 0, 1 or 2');
  }
  return value;
}
