export interface PreviewDocument {
  id: string;
  kbId: string;
  title: string;
  classification: number;
  aclGroupIds: string[];
  ownerDeptPath: string;
}

export const PERMISSION_PREVIEW_REPOSITORY = Symbol('PERMISSION_PREVIEW_REPOSITORY');

export interface PermissionPreviewRepository {
  findDocument(documentId: string): Promise<PreviewDocument | null>;
}
