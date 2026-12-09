import { createHash } from 'node:crypto';

import type { DocumentErrorCode } from './document-status.repository';

export const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024;
export const MAX_DOCUMENT_PAGES = 300;

export class DocumentValidationError extends Error {
  constructor(
    public readonly code: DocumentErrorCode,
    message: string,
    public readonly documentId?: string,
  ) {
    super(message);
    this.name = 'DocumentValidationError';
  }
}

export function computeContentMd5(buffer: Buffer): string {
  return createHash('md5').update(buffer).digest('hex');
}

export function assertDocumentSize(sizeBytes: number): void {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
    throw new Error('sizeBytes must be a non-negative integer');
  }
  if (sizeBytes > MAX_DOCUMENT_SIZE_BYTES) {
    throw new DocumentValidationError(
      'TOO_LARGE',
      `document size ${sizeBytes} exceeds the ${MAX_DOCUMENT_SIZE_BYTES} byte limit`,
    );
  }
}

/**
 * Reads the page count docreader exposes for paged formats. Formats without
 * page metadata (e.g. md/docx in v0.9.1) return null and skip the page limit.
 */
export function parsePageCount(metadata: Record<string, string>): number | null {
  const raw = metadata.page_count;
  if (!raw) {
    return null;
  }

  const pageCount = Number(raw);
  return Number.isInteger(pageCount) && pageCount > 0 ? pageCount : null;
}

export function assertPageLimit(pageCount: number | null): void {
  if (pageCount !== null && pageCount > MAX_DOCUMENT_PAGES) {
    throw new DocumentValidationError(
      'TOO_MANY_PAGES',
      `document has ${pageCount} pages, exceeding the ${MAX_DOCUMENT_PAGES} page limit`,
    );
  }
}

/** True when a Prisma unique violation came from the KB+MD5 dedupe index. */
export function isDuplicateViolation(error: unknown): boolean {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    (error as { code?: unknown }).code !== 'P2002'
  ) {
    return false;
  }

  // Prisma 7's pg adapter omits meta.target; in that case P2002 can only come
  // from the dedupe index on documents today, so treat it as a duplicate.
  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  if (target === undefined) {
    return true;
  }
  const text = Array.isArray(target)
    ? target.map((part) => (typeof part === 'string' ? part : '')).join(',')
    : typeof target === 'string'
      ? target
      : '';
  return text.includes('content_md5') || text.includes('uq_documents_kb_md5');
}
