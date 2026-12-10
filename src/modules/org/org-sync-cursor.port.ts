export interface OrgSyncCursor {
  source: string;
  revision: number;
}

export const ORG_SYNC_CURSOR = Symbol('ORG_SYNC_CURSOR');

export interface OrgSyncCursorStore {
  get(): Promise<OrgSyncCursor | null>;
  set(cursor: OrgSyncCursor): Promise<void>;
}
