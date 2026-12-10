export type UploadPolicyCode =
  'FORBIDDEN' | 'CLASSIFICATION_EXCEEDS_KB' | 'INVALID_ACL_GROUP' | 'KB_ACL_NOT_CONFIGURED';

export class UploadPolicyError extends Error {
  constructor(
    public readonly code: UploadPolicyCode,
    message: string,
  ) {
    super(message);
    this.name = 'UploadPolicyError';
  }
}
