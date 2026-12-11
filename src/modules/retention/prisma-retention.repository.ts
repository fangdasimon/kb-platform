import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { RetentionRepository } from './retention.repository';

@Injectable()
export class PrismaRetentionRepository implements RetentionRepository {
  constructor(private readonly prisma: PrismaService) {}

  countAuditBefore(cutoff: Date): Promise<number> {
    return this.prisma.auditLog.count({ where: { createdAt: { lt: cutoff } } });
  }

  async deleteAuditBatchBefore(cutoff: Date, limit: number): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM audit_logs
      WHERE created_at < ${cutoff}
      ORDER BY created_at ASC
      LIMIT ${limit}
    `;
    if (rows.length === 0) {
      return 0;
    }
    const result = await this.prisma.auditLog.deleteMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });
    return result.count;
  }

  countConversationsBefore(cutoff: Date): Promise<number> {
    return this.prisma.conversation.count({ where: { createdAt: { lt: cutoff } } });
  }

  async deleteConversationBatchBefore(cutoff: Date, limit: number): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM conversations
      WHERE created_at < ${cutoff}
      ORDER BY created_at ASC
      LIMIT ${limit}
    `;
    if (rows.length === 0) {
      return 0;
    }
    const result = await this.prisma.conversation.deleteMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });
    return result.count;
  }
}
