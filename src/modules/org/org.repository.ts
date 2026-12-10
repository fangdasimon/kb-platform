import type { OrgDirectory } from './org-directory';

export interface OrgSyncReport {
  source: string;
  departments: number;
  employees: number;
  active: number;
  left: number;
  groups: number;
}

export const ORG_SYNC_REPOSITORY = Symbol('ORG_SYNC_REPOSITORY');

export interface OrgSyncRepository {
  /** Applies a complete org snapshot in one transaction. */
  applyFull(directory: OrgDirectory): Promise<OrgSyncReport>;
}
