export type KbAdminErrorCode =
  | 'FORBIDDEN'
  | 'KB_NOT_FOUND'
  | 'DOCUMENT_NOT_FOUND'
  | 'DEPT_NOT_FOUND'
  | 'GROUP_NOT_FOUND'
  | 'KB_ACL_NOT_CONFIGURED'
  | 'INVALID_INPUT';

export class KbAdminError extends Error {
  constructor(
    public readonly code: KbAdminErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'KbAdminError';
  }
}
