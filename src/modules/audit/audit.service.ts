import { Inject, Injectable, Logger } from '@nestjs/common';

import { AUDIT_REPOSITORY, type AuditRepository } from './audit.repository';
import type { AuditQuery, AuditQueryResult, AuditRecordInput } from './audit.types';

/**
 * Audit writes are best-effort: a broken audit sink must not break a QA or
 * management request. Denials still return the same answer; the failure is
 * logged for operations.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(AUDIT_REPOSITORY) private readonly repository: AuditRepository) {}

  async record(input: AuditRecordInput): Promise<void> {
    try {
      await this.repository.create(input);
    } catch (error) {
      this.logger.error(
        `audit write failed (${input.action}/${input.result}): ${errorMessage(error)}`,
      );
    }
  }

  list(query: AuditQuery): Promise<AuditQueryResult> {
    return this.repository.list(query);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
