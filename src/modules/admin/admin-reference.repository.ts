export const ADMIN_REFERENCE_REPOSITORY = Symbol('ADMIN_REFERENCE_REPOSITORY');

export interface ReferenceDepartment {
  id: string;
  parentId: string | null;
  name: string;
  path: string;
}

export interface ReferenceAclGroup {
  id: string;
  name: string;
  type: string;
  classification: number;
}

export interface ReferenceKnowledgeBase {
  id: string;
  ownerDeptPath: string;
}

export interface ReferenceDocument {
  id: string;
  title: string;
  status: string;
  progress: number;
  classification: number;
  aclGroupIds: string[];
  errorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ListAclGroupsInput {
  type?: string;
  query?: string;
  limit: number;
}

export interface ListDocumentsInput {
  kbId: string;
  status?: string;
  classification?: number;
  cursor?: string;
  limit: number;
}

export interface DocumentPage {
  rows: ReferenceDocument[];
  nextCursor: string | null;
}

export interface AdminReferenceRepository {
  /** null paths = platform admin (all departments). */
  listDepartments(departmentPaths: string[] | null): Promise<ReferenceDepartment[]>;
  listAclGroups(input: ListAclGroupsInput): Promise<ReferenceAclGroup[]>;
  findKnowledgeBase(kbId: string): Promise<ReferenceKnowledgeBase | null>;
  listDocuments(input: ListDocumentsInput): Promise<DocumentPage>;
}
