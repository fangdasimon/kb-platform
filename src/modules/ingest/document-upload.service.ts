import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { IngestQueueService } from '../../infrastructure/queue/ingest-queue.service';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../infrastructure/storage/object-storage.port';
import type { UserAccess } from '../acl/acl.types';
import { AdminAccessService } from '../admin/admin-access.service';
import { AuditService } from '../audit/audit.service';
import {
  assertDocumentSize,
  computeContentMd5,
  DocumentValidationError,
  isDuplicateViolation,
} from './document-validation';
import {
  INGEST_REPOSITORY,
  type IngestKnowledgeBase,
  type IngestRepository,
} from './ingest.repository';
import { UploadPolicyError } from './upload-policy';

const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  md: 'text/markdown',
  txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export interface UploadDocumentInput {
  kbId: string;
  title?: string;
  fileName: string;
  fileType: string;
  buffer: Buffer;
  classification: number;
  aclGroupIds?: string[];
}

export interface UploadResult {
  documentId: string;
  taskId: string;
}

@Injectable()
export class DocumentUploadService {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(INGEST_REPOSITORY) private readonly repository: IngestRepository,
    private readonly queue: IngestQueueService,
    private readonly adminAccess: AdminAccessService,
    private readonly audit: AuditService,
  ) {}

  async upload(input: UploadDocumentInput, actor: UserAccess): Promise<UploadResult> {
    if (!input.kbId) {
      throw new Error('kbId is required');
    }
    if (!input.fileName || !input.fileType) {
      throw new Error('fileName and fileType are required');
    }
    if (input.buffer.length === 0) {
      throw new Error('Document buffer is empty');
    }
    if (
      !Number.isInteger(input.classification) ||
      input.classification < 0 ||
      input.classification > 2
    ) {
      throw new Error('classification must be an integer between 0 and 2');
    }

    assertDocumentSize(input.buffer.length);
    const knowledgeBase = await this.repository.findKnowledgeBase(input.kbId);
    if (!knowledgeBase) {
      await this.audit.record({
        actorId: actor.employeeId,
        action: 'document.upload',
        resourceType: 'knowledge_base',
        resourceId: input.kbId,
        result: 'denied',
        reason: 'KB_NOT_FOUND',
      });
      throw new DocumentValidationError('KB_NOT_FOUND', `knowledge base not found: ${input.kbId}`);
    }

    let aclGroupIds: string[];
    try {
      if (!this.adminAccess.canManageKnowledgeBase(actor, knowledgeBase.ownerDeptPath)) {
        throw new UploadPolicyError(
          'FORBIDDEN',
          'platform admin or a knowledge admin of the owner department is required',
        );
      }
      if (input.classification > knowledgeBase.classification) {
        throw new UploadPolicyError(
          'CLASSIFICATION_EXCEEDS_KB',
          `document classification ${input.classification} exceeds the knowledge base ceiling ${knowledgeBase.classification}`,
        );
      }
      aclGroupIds = await this.resolveAclGroups(input.aclGroupIds, knowledgeBase);
    } catch (error) {
      if (error instanceof UploadPolicyError) {
        await this.audit.record({
          actorId: actor.employeeId,
          action: 'document.upload',
          resourceType: 'knowledge_base',
          resourceId: input.kbId,
          result: 'denied',
          reason: error.code,
        });
      }
      throw error;
    }

    const contentMd5 = computeContentMd5(input.buffer);
    const existing = await this.repository.findByKbAndMd5(input.kbId, contentMd5);
    if (existing) {
      throw new DocumentValidationError(
        'DUPLICATE',
        `document already exists in this knowledge base: ${existing.id}`,
        existing.id,
      );
    }

    const documentId = randomUUID();
    const storageKey = `documents/${documentId}/${sanitizeFileName(input.fileName)}`;
    const contentType = CONTENT_TYPES[input.fileType.toLowerCase()] ?? 'application/octet-stream';

    await this.storage.upload(storageKey, input.buffer, contentType);

    let documentCreated = false;
    try {
      await this.repository.createPendingDocument({
        id: documentId,
        kbId: input.kbId,
        title: input.title?.trim() || input.fileName,
        sourceUri: storageKey,
        classification: input.classification,
        aclGroupIds,
        contentMd5,
        sizeBytes: BigInt(input.buffer.length),
      });
      documentCreated = true;

      const { taskId } = await this.queue.enqueueDocument(documentId);
      await this.audit.record({
        actorId: actor.employeeId,
        action: 'document.upload',
        resourceType: 'document',
        resourceId: documentId,
        result: 'allowed',
      });
      return { documentId, taskId };
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => undefined);
      if (documentCreated) {
        await this.repository.deleteDocument(documentId);
      }
      if (isDuplicateViolation(error)) {
        const duplicate = await this.repository.findByKbAndMd5(input.kbId, contentMd5);
        throw new DocumentValidationError(
          'DUPLICATE',
          `document already exists in this knowledge base: ${duplicate?.id ?? 'unknown'}`,
          duplicate?.id,
        );
      }
      throw error;
    }
  }

  /**
   * Explicit document ACL wins (validated against acl_groups); otherwise the
   * document inherits dept_subtree(owner) plus the KB-bound extra groups.
   */
  private async resolveAclGroups(
    explicit: string[] | undefined,
    knowledgeBase: IngestKnowledgeBase,
  ): Promise<string[]> {
    // The KB must have a usable default ACL even when this document overrides
    // it; otherwise the next document without an explicit ACL is invisible.
    const subtreeGroupId = await this.repository.findDeptSubtreeGroup(knowledgeBase.ownerDeptId);
    if (!subtreeGroupId) {
      throw new UploadPolicyError(
        'KB_ACL_NOT_CONFIGURED',
        `owner department ${knowledgeBase.ownerDeptId} has no dept_subtree ACL group; run org sync`,
      );
    }

    const unique = [...new Set(explicit ?? [])];
    if (unique.length > 0) {
      const existing = new Set(await this.repository.findAclGroupIds(unique));
      const missing = unique.filter((groupId) => !existing.has(groupId));
      if (missing.length > 0) {
        throw new UploadPolicyError(
          'INVALID_ACL_GROUP',
          `ACL group not found: ${missing.join(',')}`,
        );
      }
      return unique;
    }

    return [
      subtreeGroupId,
      ...knowledgeBase.aclGroupIds.filter((groupId) => groupId !== subtreeGroupId),
    ];
  }
}

function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'document';
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
  return safe || 'document';
}
