export const RETENTION_REPOSITORY = Symbol('RETENTION_REPOSITORY');

export interface RetentionRepository {
  countAuditBefore(cutoff: Date): Promise<number>;
  deleteAuditBatchBefore(cutoff: Date, limit: number): Promise<number>;
  countConversationsBefore(cutoff: Date): Promise<number>;
  /** Deleting a conversation cascades to its messages (FK ON DELETE CASCADE). */
  deleteConversationBatchBefore(cutoff: Date, limit: number): Promise<number>;
}

export interface RetentionReport {
  dryRun: boolean;
  auditCutoff: Date;
  conversationCutoff: Date;
  auditEligible: number;
  conversationsEligible: number;
  auditDeleted: number;
  conversationsDeleted: number;
}
