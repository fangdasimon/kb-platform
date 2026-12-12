export const DOCUMENT_ACL_REPOSITORY = Symbol('DOCUMENT_ACL_REPOSITORY');

export interface DocumentAclRow {
  id: string;
  kbId: string;
  title: string;
  classification: number;
  aclGroupIds: string[];
  ownerDeptId: string;
  ownerDeptPath: string;
  /** Groups the owning knowledge base grants by default. */
  kbAclGroupIds: string[];
  updatedAt: Date;
}

export interface DocumentAclRepository {
  findDocument(documentId: string): Promise<DocumentAclRow | null>;
  findGroupIds(groupIds: string[]): Promise<string[]>;
  findDeptSubtreeGroup(departmentId: string): Promise<string | null>;
  /**
   * Replaces the document ACL and the denormalised copies that retrieval reads
   * (chunks and embeddings) in one transaction. Returns the new updated_at.
   */
  updateAcl(documentId: string, aclGroupIds: string[]): Promise<{ updatedAt: Date }>;
}
