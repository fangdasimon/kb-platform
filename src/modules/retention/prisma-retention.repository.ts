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

  countMessagesBefore(cutoff: Date): Promise<number> {
    return this.prisma.message.count({ where: { createdAt: { lt: cutoff } } });
  }

  async deleteMessageBatchBefore(cutoff: Date, limit: number): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM messages
      WHERE created_at < ${cutoff}
      ORDER BY created_at ASC
      LIMIT ${limit}
    `;
    if (rows.length === 0) {
      return 0;
    }
    const result = await this.prisma.message.deleteMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });
    return result.count;
  }

  deleteEmptyConversationsBefore(cutoff: Date, limit: number): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM conversations c
      WHERE c.id IN (
        SELECT c2.id FROM conversations c2
        WHERE c2.created_at < ${cutoff}
          AND NOT EXISTS (
            SELECT 1 FROM messages m WHERE m.conversation_id = c2.id
          )
        ORDER BY c2.created_at ASC
        LIMIT ${limit}
      )
    `;
  }
}
