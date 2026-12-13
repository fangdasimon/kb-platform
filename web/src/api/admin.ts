import { apiFetch, ApiError, notifyUnauthorized } from './client';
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

export interface DocumentRow {
  id: string;
  title: string;
  status: string;
  progress: number;
  classification: number;
  aclGroupIds: string[];
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentPage {
  data: DocumentRow[];
  nextCursor: string | null;
}

export interface DocumentAcl {
  documentId: string;
  kbId: string;
  title: string;
  classification: number;
  aclGroupIds: string[];
  kbEffectiveAclGroupIds: string[];
  updatedAt: string;
}

export interface DocumentListParams {
  status?: string;
  classification?: number;
  cursor?: string;
  limit?: number;
}

export interface UploadDocumentInput {
  kbId: string;
  file: File;
  title?: string;
  classification: number;
  aclGroupIds?: string[];
}

const FILE_TYPES = new Set(['pdf', 'md', 'txt', 'docx']);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export function listDocuments(
  kbId: string,
  params: DocumentListParams = {},
): Promise<DocumentPage> {
  const query = new URLSearchParams();
  if (params.status) {
    query.set('status', params.status);
  }
  if (params.classification !== undefined) {
    query.set('classification', String(params.classification));
  }
  if (params.cursor) {
    query.set('cursor', params.cursor);
  }
  query.set('limit', String(params.limit ?? 20));
  return apiFetch<DocumentPage>(`/admin/kbs/${kbId}/documents?${query.toString()}`);
}

export function getDocumentAcl(documentId: string): Promise<DocumentAcl> {
  return apiFetch<DocumentAcl>(`/admin/documents/${documentId}/acl`);
}

export function updateDocumentAcl(documentId: string, aclGroupIds: string[]): Promise<DocumentAcl> {
  return apiFetch<DocumentAcl>(`/admin/documents/${documentId}/acl`, {
    method: 'PATCH',
    headers: csrfHeaders(),
    body: JSON.stringify({ aclGroupIds }),
  });
}

export async function uploadDocument(input: UploadDocumentInput): Promise<{
  documentId: string;
  taskId: string;
}> {
  const extension = input.file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!FILE_TYPES.has(extension)) {
    throw new Error('仅支持 pdf、md、txt、docx');
  }
  if (input.file.size === 0) {
    throw new Error('文件为空');
  }
  if (input.file.size > MAX_UPLOAD_BYTES) {
    throw new Error('文件超过 50MB 上限');
  }

  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-kb-id': input.kbId,
    'x-file-name': encodeURIComponent(input.file.name),
    'x-file-type': extension,
    'x-classification': String(input.classification),
    ...csrfHeaders(),
  };
  if (input.title?.trim()) {
    headers['x-title'] = encodeURIComponent(input.title.trim());
  }
  if (input.aclGroupIds && input.aclGroupIds.length > 0) {
    headers['x-acl-group-ids'] = JSON.stringify(input.aclGroupIds);
  }

  const response = await fetch('/documents', {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: input.file,
  });
  const body = (await response.json().catch(() => ({}))) as {
    documentId?: string;
    taskId?: string;
    error?: { code?: string; message?: string };
  };
  if (!response.ok || !body.documentId || !body.taskId) {
    const error = new ApiError(
      response.status,
      body.error?.code ?? 'UPLOAD_FAILED',
      body.error?.message ?? '上传失败',
    );
    notifyUnauthorized(error);
    throw error;
  }
  return { documentId: body.documentId, taskId: body.taskId };
}

export interface PreviewReason {
  code: string;
  message: string;
}

export interface PermissionPreview {
  actor: {
    found: boolean;
    unionId: string;
    employeeId?: string;
    name?: string;
    status?: 'active' | 'left';
  };
  document: {
    id: string;
    kbId: string;
    title: string;
    classification: number;
    aclGroupIds: string[];
  };
  allowed: boolean;
  reasons: PreviewReason[];
  clearance: number;
  groups: Array<{ id: string; type: string; name: string; classification: number }>;
  departments: Array<{ id: string; path: string; name: string }>;
}

export interface AuditLogRow {
  id: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  result: 'allowed' | 'denied';
  reason: string | null;
  ip: string | null;
  createdAt: string;
}

export interface AuditLogPage {
  items: AuditLogRow[];
  nextCursor: string | null;
}

export interface AuditLogFilters {
  actorId?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  result?: 'allowed' | 'denied';
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

export function getPermissionPreview(
  unionId: string,
  documentId: string,
): Promise<PermissionPreview> {
  const query = new URLSearchParams({ unionId, documentId });
  return apiFetch<PermissionPreview>(`/admin/permissions/preview?${query.toString()}`);
}

export function listAuditLogs(filters: AuditLogFilters = {}): Promise<AuditLogPage> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') {
      query.set(key, String(value));
    }
  }
  query.set('limit', String(filters.limit ?? 50));
  return apiFetch<AuditLogPage>(`/admin/audit-logs?${query.toString()}`);
}
