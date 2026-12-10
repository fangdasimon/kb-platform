import type { DirectoryEmployee, OrgDirectory } from './org-directory';

export interface OrgSyncReport {
  source: string;
  departments: number;
  employees: number;
  active: number;
  left: number;
  groups: number;
}

export interface OrgIncrementalInput {
  source: string;
  /** Changed employees only; department paths resolve their memberships. */
  employees: DirectoryEmployee[];
  removedEmployeeUnionIds: string[];
  /** Department code to materialised path, from the current snapshot. */
  departmentPaths: Map<string, string>;
}

export interface OrgIncrementalReport {
  employees: number;
  removed: number;
}

export const ORG_SYNC_REPOSITORY = Symbol('ORG_SYNC_REPOSITORY');

export interface OrgSyncRepository {
  /** Applies a complete org snapshot in one transaction. */
  applyFull(directory: OrgDirectory): Promise<OrgSyncReport>;
  /** Applies employee-only deltas; group/department changes escalate to full. */
  applyEmployeeChanges(input: OrgIncrementalInput): Promise<OrgIncrementalReport>;
  /** Returns human-readable drifts between the snapshot and the database. */
  inspect(directory: OrgDirectory): Promise<string[]>;
}
