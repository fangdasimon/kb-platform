export const DOCUMENT_STATUS_REPOSITORY = Symbol('DOCUMENT_STATUS_REPOSITORY');

export const DOCUMENT_STATUSES = [
  'pending',
  'parsing',
  'chunking',
  'embedding',
  'completed',
  'failed',
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_ERROR_CODES = [
  'PARSE_FAILED',
  'CHUNK_FAILED',
  'EMBEDDING_FAILED',
  'INDEX_FAILED',
  'TOO_LARGE',
  'TOO_MANY_PAGES',
  'DUPLICATE',
  'KB_NOT_FOUND',
  'STORAGE_FAILED',
  'UNKNOWN',
] as const;

export type DocumentErrorCode = (typeof DOCUMENT_ERROR_CODES)[number];

export interface DocumentStatusView {
  id: string;
  status: DocumentStatus;
  progress: number;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface DocumentTransitionPatch {
  progress?: number;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface DocumentStatusRepository {
  /** Applies the patch only when the current status is one of `from`. */
  transition(
    documentId: string,
    from: readonly DocumentStatus[],
    to: DocumentStatus,
    patch?: DocumentTransitionPatch,
  ): Promise<boolean>;
  findStatus(documentId: string): Promise<DocumentStatusView | null>;
  /** Owner department path of the document's KB, for admin checks. */
  findKbOwnerPath(documentId: string): Promise<string | null>;
}
