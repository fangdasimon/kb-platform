import { Inject, Injectable } from '@nestjs/common';

import { AclService } from '../acl/acl.service';
import type { AccessGroup, AccessReason, UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { AdminAccessService } from './admin-access.service';
import { KbAdminError } from './kb-admin.errors';
import {
  PERMISSION_PREVIEW_REPOSITORY,
  type PermissionPreviewRepository,
} from './permission-preview.repository';

export type PreviewReasonCode = AccessReason['code'] | 'EMPLOYEE_NOT_FOUND';

export interface PreviewReason {
  code: PreviewReasonCode;
  message: string;
}

export interface PreviewActor {
  found: boolean;
  unionId: string;
  employeeId?: string;
  name?: string;
  status?: 'active' | 'left';
}

export interface PermissionPreviewDto {
  actor: PreviewActor;
  document: {
    id: string;
    kbId: string;
    title: string;
    classification: number;
    aclGroupIds: string[];
  };
  allowed: boolean;
  reasons: PreviewReason[];
  clearance: number;
  groups: AccessGroup[];
  departments: { id: string; path: string; name: string }[];
}

/**
 * Admin-only "why can/can't this person see this document" endpoint. The
 * decision itself comes from the same AclService used by retrieval; this
 * service only adds context (groups, departments, clearance) for the answer.
 */
@Injectable()
export class PermissionPreviewService {
  constructor(
    @Inject(PERMISSION_PREVIEW_REPOSITORY)
    private readonly repository: PermissionPreviewRepository,
    private readonly acl: AclService,
    private readonly adminAccess: AdminAccessService,
    private readonly audit: AuditService,
  ) {}

  async preview(
    actor: UserAccess,
    targetUnionId: string,
    documentId: string,
  ): Promise<PermissionPreviewDto> {
    const document = await this.repository.findDocument(documentId);
    if (!document) {
      throw new KbAdminError('DOCUMENT_NOT_FOUND', `document not found: ${documentId}`);
    }
    await this.adminAccess.assertCanManageKnowledgeBase(actor, document.ownerDeptPath);

    const target = await this.acl.getUserAccessByUnionId(targetUnionId);
    const documentView = {
      id: document.id,
      kbId: document.kbId,
      title: document.title,
      classification: document.classification,
      aclGroupIds: document.aclGroupIds,
    };

    if (!target) {
      await this.audit.record({
        actorId: actor.employeeId,
        action: 'permission.preview',
        resourceType: 'document',
        resourceId: document.id,
        result: 'denied',
        reason: 'EMPLOYEE_NOT_FOUND',
      });
      return {
        actor: { found: false, unionId: targetUnionId },
        document: documentView,
        allowed: false,
        reasons: [
          {
            code: 'EMPLOYEE_NOT_FOUND',
            message: '未找到该员工，无法判断权限；请先确认组织架构已同步。',
          },
        ],
        clearance: 0,
        groups: [],
        departments: [],
      };
    }

    const decision = this.acl.canReadDocument(target, documentView);
    await this.audit.record({
      actorId: actor.employeeId,
      action: 'permission.preview',
      resourceType: 'document',
      resourceId: document.id,
      result: decision.allowed ? 'allowed' : 'denied',
      reason: decision.reasons[0]?.code ?? null,
    });
    return {
      actor: {
        found: true,
        unionId: target.unionId,
        employeeId: target.employeeId,
        name: target.name,
        status: target.status,
      },
      document: documentView,
      allowed: decision.allowed,
      reasons: decision.reasons,
      clearance: target.clearance,
      groups: target.groups,
      departments: target.departments,
    };
  }
}
