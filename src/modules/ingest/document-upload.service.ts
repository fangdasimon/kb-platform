import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { IngestQueueService } from '../../infrastructure/queue/ingest-queue.service';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../infrastructure/storage/object-storage.port';
import {
  assertDocumentSize,
  computeContentMd5,
  DocumentValidationError,
  isDuplicateViolation,
} from './document-validation';
import { INGEST_REPOSITORY, type IngestRepository } from './ingest.repository';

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
  ) {}

  async upload(input: UploadDocumentInput): Promise<UploadResult> {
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
    if (!(await this.repository.knowledgeBaseExists(input.kbId))) {
      throw new DocumentValidationError('KB_NOT_FOUND', `knowledge base not found: ${input.kbId}`);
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
    const aclGroupIds = input.aclGroupIds ?? [];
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
}

function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'document';
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
  return safe || 'document';
}
