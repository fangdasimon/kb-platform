import { Inject, Injectable } from '@nestjs/common';

import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { AdminAccessService } from './admin-access.service';
import {
  ADMIN_REFERENCE_REPOSITORY,
  type AdminReferenceRepository,
  type ListAclGroupsInput,
  type ListDocumentsInput,
  type ReferenceDocument,
} from './admin-reference.repository';
import { KbAdminError } from './kb-admin.errors';

export interface DepartmentDto {
  id: string;
  parentId: string | null;
  name: string;
  path: string;
}

export interface AclGroupDto {
  id: string;
  name: string;
  type: string;
  classification: number;
}

export interface DocumentListDto {
  data: ReferenceDocument[];
  nextCursor: string | null;
}

const ACL_GROUP_TYPES = new Set(['dept', 'dept_subtree', 'group', 'user']);

@Injectable()
export class AdminReferenceService {
  constructor(
    @Inject(ADMIN_REFERENCE_REPOSITORY)
    private readonly repository: AdminReferenceRepository,
    private readonly adminAccess: AdminAccessService,
    private readonly audit: AuditService,
  ) {}

  async departments(actor: UserAccess): Promise<DepartmentDto[]> {
    const scope = await this.adminScope(actor, 'department');
    const rows = await this.repository.listDepartments(scope);
    return rows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      path: row.path,
    }));
  }

  async aclGroups(actor: UserAccess, input: ListAclGroupsInput): Promise<AclGroupDto[]> {
    await this.adminScope(actor, 'acl_group');
    if (input.type !== undefined && !ACL_GROUP_TYPES.has(input.type)) {
      throw new KbAdminError('INVALID_INPUT', 'type is not a valid ACL group type');
    }
    if (input.query !== undefined && input.query.length > 80) {
      throw new KbAdminError('INVALID_INPUT', 'q must be at most 80 characters');
    }
    const rows = await this.repository.listAclGroups(input);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      classification: row.classification,
    }));
  }

  async documents(
    actor: UserAccess,
    kbId: string,
    input: Omit<ListDocumentsInput, 'kbId'>,
  ): Promise<DocumentListDto> {
    const knowledgeBase = await this.repository.findKnowledgeBase(kbId);
    if (!knowledgeBase) {
      throw new KbAdminError('KB_NOT_FOUND', `knowledge base not found: ${kbId}`);
    }
    await this.adminAccess.assertCanManageKnowledgeBase(actor, knowledgeBase.ownerDeptPath);
    const page = await this.repository.listDocuments({ ...input, kbId });
    return { data: page.rows, nextCursor: page.nextCursor };
  }

  /** null = all departments (platform admin); otherwise direct-dept subtrees. */
  private async adminScope(
    actor: UserAccess,
    resourceType: 'department' | 'acl_group',
  ): Promise<string[] | null> {
    if (this.adminAccess.isPlatformAdmin(actor)) {
      return null;
    }
    if (this.adminAccess.isKnowledgeAdmin(actor)) {
      return actor.directDepartments.map((department) => department.path);
    }
    await this.audit.record({
      actorId: actor.employeeId,
      action: 'admin.denied',
      resourceType,
      resourceId: null,
      result: 'denied',
      reason: 'FORBIDDEN',
    });
    throw new KbAdminError('FORBIDDEN', 'admin role is required');
  }
}
