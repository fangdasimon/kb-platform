export const RETENTION_REPOSITORY = Symbol('RETENTION_REPOSITORY');

export interface RetentionRepository {
  countAuditBefore(cutoff: Date): Promise<number>;
  deleteAuditBatchBefore(cutoff: Date, limit: number): Promise<number>;
  countMessagesBefore(cutoff: Date): Promise<number>;
  deleteMessageBatchBefore(cutoff: Date, limit: number): Promise<number>;
  /** Removes old conversations that no longer have any message. */
  deleteEmptyConversationsBefore(cutoff: Date, limit: number): Promise<number>;
}

export interface RetentionReport {
  dryRun: boolean;
  auditCutoff: Date;
  messageCutoff: Date;
  auditEligible: number;
  messagesEligible: number;
  auditDeleted: number;
  messagesDeleted: number;
  conversationsDeleted: number;
}
