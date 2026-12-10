import { Inject, Injectable, Logger } from '@nestjs/common';

import { HR_PROVIDER, type HrProvider } from './hr-provider.port';
import { ORG_SYNC_REPOSITORY, type OrgSyncReport, type OrgSyncRepository } from './org.repository';
import { buildOrgDirectory } from './org-directory';
import { ORG_SYNC_CURSOR, type OrgSyncCursorStore } from './org-sync-cursor.port';

export type OrgFullSyncReason =
  'no-cursor' | 'source-change' | 'department-change' | 'group-change';

export interface OrgSyncRunReport {
  mode: 'incremental' | 'full';
  source: string;
  revision: number;
  employees: number;
  removed: number;
  groups: number;
  reason?: OrgFullSyncReason;
}

export interface OrgReconcileReport {
  source: string;
  revision: number;
  drifted: boolean;
  drifts: string[];
  repaired: boolean;
}

/**
 * Applies the HR source to the org tables. Full sync writes the whole snapshot;
 * incremental sync applies employee-only deltas and escalates to full sync for
 * department or manual-group changes (rare, structural). Reconciliation compares
 * the snapshot with the database and repairs any drift with a full sync.
 */
@Injectable()
export class OrgSyncService {
  private readonly logger = new Logger(OrgSyncService.name);

  constructor(
    @Inject(HR_PROVIDER) private readonly provider: HrProvider,
    @Inject(ORG_SYNC_REPOSITORY) private readonly repository: OrgSyncRepository,
    @Inject(ORG_SYNC_CURSOR) private readonly cursor: OrgSyncCursorStore,
  ) {}

  async fullSync(): Promise<OrgSyncReport> {
    return (await this.applySnapshot()).report;
  }

  async incrementalSync(): Promise<OrgSyncRunReport> {
    const saved = await this.readCursor();
    if (!saved) {
      return this.runFull('no-cursor');
    }

    const changes = await this.provider.fetchChanges(saved.revision);
    if (changes.source !== saved.source) {
      return this.runFull('source-change');
    }
    if (changes.departments.length > 0) {
      return this.runFull('department-change');
    }
    if (changes.groups.length > 0) {
      return this.runFull('group-change');
    }

    const changedUnionIds = new Set(changes.employees.map((employee) => employee.unionId));
    if (changedUnionIds.size === 0 && changes.removedEmployeeUnionIds.length === 0) {
      await this.persistCursor(changes.source, changes.revision);
      return {
        mode: 'incremental',
        source: changes.source,
        revision: changes.revision,
        employees: 0,
        removed: 0,
        groups: 0,
      };
    }

    // The snapshot supplies department paths and filters members of left
    // employees; only the changed employees are written.
    const snapshot = await this.provider.fetchSnapshot();
    const directory = buildOrgDirectory(snapshot);
    const employees = directory.employees.filter((employee) =>
      changedUnionIds.has(employee.unionId),
    );

    const report = await this.repository.applyEmployeeChanges({
      source: directory.source,
      employees,
      removedEmployeeUnionIds: changes.removedEmployeeUnionIds,
      departmentPaths: new Map(
        directory.departments.map((department) => [department.code, department.path]),
      ),
    });
    await this.persistCursor(directory.source, changes.revision);

    return {
      mode: 'incremental',
      source: directory.source,
      revision: changes.revision,
      employees: report.employees,
      removed: report.removed,
      groups: 0,
    };
  }

  async reconcile(): Promise<OrgReconcileReport> {
    const snapshot = await this.provider.fetchSnapshot();
    const directory = buildOrgDirectory(snapshot);
    const drifts = await this.repository.inspect(directory);

    if (drifts.length === 0) {
      return {
        source: directory.source,
        revision: directory.revision,
        drifted: false,
        drifts: [],
        repaired: false,
      };
    }

    this.logger.warn(
      `organisation drift detected for ${directory.source} (${drifts.length}): ${drifts
        .slice(0, 5)
        .join('; ')}`,
    );
    await this.repository.applyFull(directory);
    await this.persistCursor(directory.source, directory.revision);

    return {
      source: directory.source,
      revision: directory.revision,
      drifted: true,
      drifts,
      repaired: true,
    };
  }

  private async runFull(reason: OrgFullSyncReason): Promise<OrgSyncRunReport> {
    const { report, revision, source } = await this.applySnapshot();
    return {
      mode: 'full',
      source,
      revision,
      employees: report.employees,
      removed: 0,
      groups: report.groups,
      reason,
    };
  }

  private async applySnapshot(): Promise<{
    report: OrgSyncReport;
    revision: number;
    source: string;
  }> {
    const snapshot = await this.provider.fetchSnapshot();
    const report = await this.repository.applyFull(buildOrgDirectory(snapshot));
    await this.persistCursor(snapshot.source, snapshot.revision);
    return { report, revision: snapshot.revision, source: snapshot.source };
  }

  private async readCursor(): Promise<{ source: string; revision: number } | null> {
    try {
      return await this.cursor.get();
    } catch (error) {
      this.logger.warn(
        `cannot read org sync cursor, falling back to full sync: ${errorMessage(error)}`,
      );
      return null;
    }
  }

  private async persistCursor(source: string, revision: number): Promise<void> {
    try {
      await this.cursor.set({ source, revision });
    } catch (error) {
      // A lost cursor only causes the next tick to re-apply an idempotent
      // snapshot; it must not fail the sync itself.
      this.logger.warn(`cannot persist org sync cursor: ${errorMessage(error)}`);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
