import { Injectable } from '@nestjs/common';

import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { KbAdminError } from './kb-admin.errors';

export const PLATFORM_ADMIN_GROUP = '平台管理员';
export const KNOWLEDGE_ADMIN_GROUP = '知识管理员';

/**
 * Platform admins manage every KB; knowledge admins only manage KBs owned by
 * their own department or one of its descendants. The check uses the already
 * expanded department closure from AclService.
 */
@Injectable()
export class AdminAccessService {
  constructor(private readonly audit: AuditService) {}

  isPlatformAdmin(access: UserAccess): boolean {
    return access.groups.some(
      (group) => group.type === 'group' && group.name === PLATFORM_ADMIN_GROUP,
    );
  }

  isKnowledgeAdmin(access: UserAccess): boolean {
    return access.groups.some(
      (group) => group.type === 'group' && group.name === KNOWLEDGE_ADMIN_GROUP,
    );
  }

  canManageKnowledgeBase(access: UserAccess, ownerDeptPath: string): boolean {
    if (access.status !== 'active') {
      return false;
    }
    if (this.isPlatformAdmin(access)) {
      return true;
    }
    if (!this.isKnowledgeAdmin(access)) {
      return false;
    }

    return access.directDepartments.some(
      (department) =>
        ownerDeptPath === department.path || ownerDeptPath.startsWith(`${department.path}/`),
    );
  }

  async assertCanManageKnowledgeBase(access: UserAccess, ownerDeptPath: string): Promise<void> {
    if (!this.canManageKnowledgeBase(access, ownerDeptPath)) {
      await this.audit.record({
        actorId: access.employeeId,
        action: 'admin.denied',
        resourceType: 'knowledge_base',
        resourceId: null,
        result: 'denied',
        reason: 'FORBIDDEN',
      });
      throw new KbAdminError('FORBIDDEN', 'not allowed to manage this knowledge base');
    }
  }
}
