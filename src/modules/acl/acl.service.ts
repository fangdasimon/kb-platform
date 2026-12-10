import { Inject, Injectable } from '@nestjs/common';

import type { RetrievalScope } from '../retrieval/retrieval.repository';
import { ACL_REPOSITORY, type AclRepository } from './acl.repository';
import type { AccessDecision, AccessReason, DocumentAcl, UserAccess } from './acl.types';

/**
 * Single decision path: user groups intersect the document ACL and the user's
 * clearance covers the document classification. Both conditions are required;
 * every denial carries a machine-readable reason for preview and audit.
 */
@Injectable()
export class AclService {
  constructor(@Inject(ACL_REPOSITORY) private readonly repository: AclRepository) {}

  async getUserAccessByUnionId(unionId: string): Promise<UserAccess | null> {
    const employee = await this.repository.findEmployeeByUnionId(unionId);
    return this.buildAccess(employee);
  }

  async getUserAccess(employeeId: string): Promise<UserAccess | null> {
    const employee = await this.repository.findEmployeeById(employeeId);
    return this.buildAccess(employee);
  }

  async findDocument(documentId: string): Promise<DocumentAcl | null> {
    return this.repository.findDocument(documentId);
  }

  canReadDocument(access: UserAccess, document: DocumentAcl): AccessDecision {
    const reasons: AccessReason[] = [];

    if (access.status !== 'active') {
      reasons.push({
        code: 'EMPLOYEE_INACTIVE',
        message: '员工已离职，无法访问知识库内容。',
      });
      return { allowed: false, reasons };
    }

    const groupMatched = document.aclGroupIds.some((groupId) =>
      access.groups.some((group) => group.id === groupId),
    );
    if (!groupMatched) {
      reasons.push({
        code: 'ACL_GROUP_MISMATCH',
        message: `《${document.title}》未授权给你的组织或项目组，你暂无权限查看。`,
      });
    }

    if (access.clearance < document.classification) {
      reasons.push({
        code: 'CLASSIFICATION_TOO_LOW',
        message: `《${document.title}》的密级高于你的访问级别，你暂无权限查看。`,
      });
    }

    return { allowed: reasons.length === 0, reasons };
  }

  toRetrievalScope(access: UserAccess): RetrievalScope {
    return {
      aclGroupIds: access.groups.map((group) => group.id),
      maxClassification: access.clearance,
    };
  }

  private async buildAccess(
    employee: { id: string; unionId: string; name: string; status: 'active' | 'left' } | null,
  ): Promise<UserAccess | null> {
    if (!employee) {
      return null;
    }

    const departments =
      employee.status === 'active' ? await this.repository.findDepartmentClosure(employee.id) : [];
    const directDepartments =
      employee.status === 'active' ? await this.repository.findDirectDepartments(employee.id) : [];
    const groups =
      employee.status === 'active'
        ? await this.repository.findGroups(
            employee.id,
            departments.map((department) => department.id),
          )
        : [];
    const clearance = groups.reduce((highest, group) => Math.max(highest, group.classification), 0);

    return {
      employeeId: employee.id,
      unionId: employee.unionId,
      name: employee.name,
      status: employee.status,
      departments,
      directDepartments,
      groups,
      clearance,
    };
  }
}
