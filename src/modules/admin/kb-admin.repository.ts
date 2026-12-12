export interface DepartmentRef {
  id: string;
  path: string;
  name: string;
}

export interface KnowledgeBaseRow {
  id: string;
  name: string;
  ownerDeptId: string;
  ownerDeptPath: string;
  defaultPermission: string;
  classification: number;
  aclGroupIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateKnowledgeBaseInput {
  name: string;
  ownerDeptId: string;
  defaultPermission: string;
  classification: number;
  aclGroupIds: string[];
  createdBy: string;
}

export interface UpdateKnowledgeBaseInput {
  name?: string;
  ownerDeptId?: string;
  defaultPermission?: string;
  classification?: number;
  aclGroupIds?: string[];
}

export const KB_ADMIN_REPOSITORY = Symbol('KB_ADMIN_REPOSITORY');

export interface KbAdminRepository {
  findDepartment(departmentId: string): Promise<DepartmentRef | null>;
  findGroupIds(groupIds: string[]): Promise<string[]>;
  findDeptSubtreeGroup(departmentId: string): Promise<string | null>;
  create(input: CreateKnowledgeBaseInput): Promise<KnowledgeBaseRow>;
  update(knowledgeBaseId: string, input: UpdateKnowledgeBaseInput): Promise<KnowledgeBaseRow>;
  findById(knowledgeBaseId: string): Promise<KnowledgeBaseRow | null>;
  list(ownerDeptId?: string): Promise<KnowledgeBaseRow[]>;
  /** KBs owned by any department under one of the direct-department paths. */
  listManaged(directDepartmentPaths: string[]): Promise<KnowledgeBaseRow[]>;
}
