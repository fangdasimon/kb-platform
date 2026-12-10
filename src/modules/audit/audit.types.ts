export type AuditResult = 'allowed' | 'denied';

export interface AuditRecordInput {
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  result: AuditResult;
  reason?: string | null;
  ip?: string | null;
}

export interface AuditLogView {
  id: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  result: AuditResult;
  reason: string | null;
  ip: string | null;
  createdAt: Date;
}

export interface AuditCursor {
  createdAt: Date;
  id: string;
}

export interface AuditQuery {
  actorId?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  result?: AuditResult;
  from?: Date;
  to?: Date;
  limit: number;
  cursor?: AuditCursor;
}

export interface AuditQueryResult {
  items: AuditLogView[];
  nextCursor: AuditCursor | null;
}
