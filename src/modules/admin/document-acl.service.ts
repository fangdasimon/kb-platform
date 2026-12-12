import { Inject, Injectable, Logger } from '@nestjs/common';

import { MetricsService } from '../../common/metrics/metrics.service';
import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
import { AdminAccessService } from './admin-access.service';
import { DocumentAclError } from './document-acl.errors';
import {
  DOCUMENT_ACL_REPOSITORY,
  type DocumentAclRepository,
  type DocumentAclRow,
} from './document-acl.repository';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DocumentAclDto {
  documentId: string;
  kbId: string;
  title: string;
  classification: number;
  aclGroupIds: string[];
  /** What the owning knowledge base grants by default, for operator context. */
  kbEffectiveAclGroupIds: string[];
  updatedAt: string;
}

/**
 * Document-level ACL overrides (v1.1). A document ACL is the authoritative
 * allow-list; writing it also refreshes the chunks/embeddings copies in the
 * same transaction so retrieval cannot keep serving the previous groups.
 */
@Injectable()
export class DocumentAclService {
  private readonly logger = new Logger(DocumentAclService.name);

  constructor(
    @Inject(DOCUMENT_ACL_REPOSITORY) private readonly repository: DocumentAclRepository,
    private readonly adminAccess: AdminAccessService,
    private readonly audit: AuditService,
    private readonly metrics: MetricsService,
  ) {}

  async getAcl(actor: UserAccess, documentId: string): Promise<DocumentAclDto> {
    const document = await this.findDocument(documentId);
    await this.assertCanManage(actor, document, 'document.acl.read');
    return this.toDto(document);
  }

  async updateAcl(
    actor: UserAccess,
    documentId: string,
    aclGroupIds: string[],
  ): Promise<DocumentAclDto> {
    const document = await this.findDocument(documentId);
    await this.assertCanManage(actor, document, 'document.acl.update');

    const groups = await this.assertGroups(aclGroupIds);
    const { updatedAt } = await this.repository.updateAcl(document.id, groups);

    this.metrics.recordAclChange('updated');
    this.logger.log({
      event: 'document_acl_updated',
      documentId: document.id,
      kbId: document.kbId,
      actorId: actor.employeeId,
      groupCount: groups.length,
    });
    await this.audit.record({
      actorId: actor.employeeId,
      action: 'document.acl.update',
      resourceType: 'document',
      resourceId: document.id,
      result: 'allowed',
    });

    return {
      ...(await this.toDto(document)),
      aclGroupIds: groups,
      updatedAt: updatedAt.toISOString(),
    };
  }

  private async findDocument(documentId: string): Promise<DocumentAclRow> {
    if (typeof documentId !== 'string' || !UUID_PATTERN.test(documentId)) {
      throw new DocumentAclError('INVALID_INPUT', 'documentId must be a UUID');
    }
    const document = await this.repository.findDocument(documentId);
    if (!document) {
      throw new DocumentAclError('DOCUMENT_NOT_FOUND', `document not found: ${documentId}`);
    }
    return document;
  }

  private async assertCanManage(
    actor: UserAccess,
    document: DocumentAclRow,
    action: 'document.acl.read' | 'document.acl.update',
  ): Promise<void> {
    if (this.adminAccess.canManageKnowledgeBase(actor, document.ownerDeptPath)) {
      return;
    }
    if (action === 'document.acl.update') {
      this.metrics.recordAclChange('denied');
    }
    await this.audit.record({
      actorId: actor.employeeId,
      action,
      resourceType: 'document',
      resourceId: document.id,
      result: 'denied',
      reason: 'FORBIDDEN',
    });
    throw new DocumentAclError('FORBIDDEN', 'not allowed to manage this document');
  }

  /**
   * An empty override is rejected rather than stored: it would silently hide
   * the document from everyone, which is almost never the intent.
   */
  private async assertGroups(groupIds: string[]): Promise<string[]> {
    if (!Array.isArray(groupIds)) {
      throw new DocumentAclError('INVALID_INPUT', 'aclGroupIds must be an array of UUIDs');
    }
    for (const groupId of groupIds) {
      if (typeof groupId !== 'string' || !UUID_PATTERN.test(groupId)) {
        throw new DocumentAclError('INVALID_INPUT', 'aclGroupIds must be an array of UUIDs');
      }
    }
    const unique = [...new Set(groupIds.map((groupId) => groupId.toLowerCase()))];
    if (unique.length === 0) {
      throw new DocumentAclError(
        'ACL_EMPTY',
        'aclGroupIds must contain at least one group; use the knowledge base ACL to reset',
      );
    }

    const existing = new Set(await this.repository.findGroupIds(unique));
    const missing = unique.filter((groupId) => !existing.has(groupId));
    if (missing.length > 0) {
      throw new DocumentAclError('GROUP_NOT_FOUND', `ACL group not found: ${missing.join(',')}`);
    }
    return unique;
  }

  private async toDto(document: DocumentAclRow): Promise<DocumentAclDto> {
    const subtreeGroupId = await this.repository.findDeptSubtreeGroup(document.ownerDeptId);
    const kbEffectiveAclGroupIds = subtreeGroupId
      ? [subtreeGroupId, ...document.kbAclGroupIds.filter((groupId) => groupId !== subtreeGroupId)]
      : document.kbAclGroupIds;
    return {
      documentId: document.id,
      kbId: document.kbId,
      title: document.title,
      classification: document.classification,
      aclGroupIds: document.aclGroupIds,
      kbEffectiveAclGroupIds,
      updatedAt: document.updatedAt.toISOString(),
    };
  }
}
