import type { AuditQuery, AuditQueryResult, AuditRecordInput } from './audit.types';

export const AUDIT_REPOSITORY = Symbol('AUDIT_REPOSITORY');

export interface AuditRepository {
  create(input: AuditRecordInput): Promise<void>;
  list(query: AuditQuery): Promise<AuditQueryResult>;
}
