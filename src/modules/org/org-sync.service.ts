import { Inject, Injectable } from '@nestjs/common';

import { HR_PROVIDER, type HrProvider } from './hr-provider.port';
import { ORG_SYNC_REPOSITORY, type OrgSyncReport, type OrgSyncRepository } from './org.repository';
import { buildOrgDirectory } from './org-directory';

/**
 * Applies the HR source to the org tables. A snapshot is mapped into ACL
 * groups before persistence so retrieval only ever filters on UUID arrays.
 */
@Injectable()
export class OrgSyncService {
  constructor(
    @Inject(HR_PROVIDER) private readonly provider: HrProvider,
    @Inject(ORG_SYNC_REPOSITORY) private readonly repository: OrgSyncRepository,
  ) {}

  async fullSync(): Promise<OrgSyncReport> {
    const snapshot = await this.provider.fetchSnapshot();
    return this.repository.applyFull(buildOrgDirectory(snapshot));
  }
}
