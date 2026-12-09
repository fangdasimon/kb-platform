import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/db/prisma.service';
import type { EmployeeIdentity, QaRepository, SaveExchangeInput } from './qa.repository';

@Injectable()
export class PrismaQaRepository implements QaRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findActiveEmployeeByUnionId(unionId: string): Promise<EmployeeIdentity | null> {
    return this.prisma.employee.findFirst({
      where: { unionId, status: 'active' },
      select: { id: true },
    });
  }

  async saveExchange(input: SaveExchangeInput): Promise<void> {
    const now = Date.now();

    await this.prisma.$transaction(async (tx) => {
      await tx.conversation.upsert({
        where: { id: input.conversationId },
        create: {
          id: input.conversationId,
          userId: input.employeeId,
          channel: input.channel,
        },
        update: {},
      });

      await tx.message.createMany({
        data: [
          {
            conversationId: input.conversationId,
            role: 'user',
            content: input.question,
            renderedContent: input.question,
            references: [],
            createdAt: new Date(now),
          },
          {
            conversationId: input.conversationId,
            role: 'assistant',
            content: input.answer,
            renderedContent: input.answer,
            references: input.references as unknown as Prisma.InputJsonValue,
            createdAt: new Date(now + 1),
          },
        ],
      });
    });
  }
}
