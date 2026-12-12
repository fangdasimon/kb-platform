import { apiFetch } from './client';
import { csrfHeaders } from '../auth/session';

export interface KnowledgeBase {
  id: string;
  name: string;
  ownerDeptId: string;
  ownerDeptPath: string;
  defaultPermission: string;
  classification: number;
  aclGroupIds: string[];
  effectiveAclGroupIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Department {
  id: string;
  parentId: string | null;
  name: string;
  path: string;
}

export interface AclGroup {
  id: string;
  name: string;
  type: string;
  classification: number;
}

export interface KnowledgeBaseInput {
  name: string;
  ownerDeptId: string;
  defaultPermission: string;
  classification: number;
  aclGroupIds: string[];
}

export function listManagedKnowledgeBases(): Promise<KnowledgeBase[]> {
  return apiFetch<KnowledgeBase[]>('/admin/kbs?scope=managed');
}

export function listDepartments(): Promise<Department[]> {
  return apiFetch<Department[]>('/admin/departments');
}

export function listAclGroups(): Promise<AclGroup[]> {
  return apiFetch<AclGroup[]>('/admin/acl-groups?limit=500');
}

export function createKnowledgeBase(input: KnowledgeBaseInput): Promise<KnowledgeBase> {
  return apiFetch<KnowledgeBase>('/admin/kbs', {
    method: 'POST',
    headers: csrfHeaders(),
    body: JSON.stringify(input),
  });
}

export function updateKnowledgeBase(
  knowledgeBaseId: string,
  input: KnowledgeBaseInput,
): Promise<KnowledgeBase> {
  return apiFetch<KnowledgeBase>(`/admin/kbs/${knowledgeBaseId}`, {
    method: 'PATCH',
    headers: csrfHeaders(),
    body: JSON.stringify(input),
  });
}
