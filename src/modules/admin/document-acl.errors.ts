export type DocumentAclErrorCode =
  | 'DOCUMENT_NOT_FOUND'
  | 'KB_NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_INPUT'
  | 'ACL_EMPTY'
  | 'GROUP_NOT_FOUND';

export class DocumentAclError extends Error {
  constructor(
    public readonly code: DocumentAclErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DocumentAclError';
  }
}
