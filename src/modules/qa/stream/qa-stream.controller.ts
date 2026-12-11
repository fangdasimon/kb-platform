import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';

import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import { currentRequestId } from '../../../common/logging/request-context';
import { AuditService } from '../../audit/audit.service';
import { type AuthenticatedRequest, EmployeeAuthGuard } from '../../auth/employee-auth.guard';
import { type QaRequest, QaService, UnknownEmployeeError } from '../qa.service';
import { QA_EVENT_STORE, type QaEvent, type QaEventStore } from './qa-event.types';

const MAX_QUESTION_LENGTH = 1000;
const MAX_SESSION_ID_LENGTH = 200;
const STREAM_POLL_MS = 50;
const STREAM_TIMEOUT_MS = 120_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StreamRequestBody {
  question: string;
  sessionId: string;
}

@Controller('qa')
@UseGuards(EmployeeAuthGuard)
export class QaStreamController {
  private readonly logger = new Logger(QaStreamController.name);

  constructor(
    @Inject(QA_EVENT_STORE) private readonly events: QaEventStore,
    private readonly qa: QaService,
    private readonly audit: AuditService,
  ) {}

  @Post('stream')
  async stream(
    @Body() body: unknown,
    @Req() httpRequest: AuthenticatedRequest,
    @Res() res: ServerResponse,
  ): Promise<void> {
    const request = parseStreamRequest(body);
    const access = httpRequest.access;
    if (!access) {
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee identity is required'));
    }

    const messageId = randomUUID();
    await this.events.register(messageId, access.employeeId);
    const qaRequest: QaRequest = {
      unionId: access.unionId,
      channel: 'web',
      conversationKey: request.sessionId,
      question: request.question,
      access,
    };
    void this.generate(messageId, qaRequest);

    await this.pipe(res, messageId, 0);
  }

  @Get('stream/:messageId')
  async replay(
    @Param('messageId') messageId: string,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Req() httpRequest: AuthenticatedRequest,
    @Res() res: ServerResponse,
  ): Promise<void> {
    const access = httpRequest.access;
    if (!access) {
      throw new ForbiddenException(envelope('FORBIDDEN', 'employee identity is required'));
    }
    if (!UUID_PATTERN.test(messageId)) {
      throw new BadRequestException(envelope('INVALID_MESSAGE_ID', 'messageId must be a UUID'));
    }

    const afterId = parseLastEventId(lastEventId);
    if (!(await this.events.exists(messageId))) {
      throw new NotFoundException(envelope('NOT_FOUND', 'stream not found'));
    }

    // messageId is not a bearer token: replay is limited to the employee who
    // started the stream. Missing ownership fails closed.
    const owner = await this.events.getOwner(messageId);
    if (!owner || owner !== access.employeeId) {
      await this.audit.record({
        actorId: access.employeeId,
        action: 'qa.answer',
        resourceType: 'message',
        resourceId: messageId,
        result: 'denied',
        reason: 'STREAM_OWNER_MISMATCH',
      });
      throw new ForbiddenException(
        envelope('FORBIDDEN', 'stream does not belong to this employee'),
      );
    }

    await this.pipe(res, messageId, afterId);
  }

  private async generate(messageId: string, request: QaRequest): Promise<void> {
    try {
      const answer = await this.qa.answer(
        request,
        async (token) => {
          await this.events.append(messageId, 'answer', { text: token });
        },
        async (references) => {
          await this.events.append(messageId, 'references', references);
        },
      );

      await this.events.append(messageId, 'complete', {
        messageId,
        answer: answer.answer,
        references: answer.references,
      });
    } catch (error) {
      const unknownEmployee = error instanceof UnknownEmployeeError;
      const code = unknownEmployee ? 'UNKNOWN_EMPLOYEE' : 'QA_FAILED';
      const message = unknownEmployee
        ? '未找到你的员工信息，请联系管理员完成组织架构同步。'
        : '抱歉，处理失败，请稍后重试。';

      // Structured so load-test/incident analysis can count SSE failures
      // without guessing from prose logs.
      this.logger.warn(
        {
          event: 'qa_stream_failed',
          messageId,
          code,
          error: errorMessage(error),
          requestId: currentRequestId() ?? null,
        },
        `Stream ${messageId} failed: ${errorMessage(error)}`,
      );
      await this.events
        .append(messageId, 'error', { code, message })
        .catch((appendError: unknown) => {
          this.logger.error(
            `Failed to persist stream error for ${messageId}: ${errorMessage(appendError)}`,
          );
        });
    }
  }

  private async pipe(
    res: ServerResponse,
    messageId: string,
    afterId: number,
    knownEvents?: QaEvent[],
  ): Promise<void> {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('x-message-id', messageId);
    res.flushHeaders();

    let closed = false;
    res.on('close', () => {
      closed = true;
    });

    let cursor = afterId;
    const initial = knownEvents ?? (await this.events.list(messageId, 0));
    const terminal = initial.find((event) => event.type === 'complete' || event.type === 'error');
    if (terminal && cursor >= terminal.id) {
      res.end();
      return;
    }

    const deadline = Date.now() + STREAM_TIMEOUT_MS;

    while (!closed && Date.now() < deadline) {
      const events = await this.events.list(messageId, cursor);
      for (const event of events) {
        if (closed) {
          return;
        }
        writeEvent(res, event);
        cursor = event.id;
        if (event.type === 'complete' || event.type === 'error') {
          res.end();
          return;
        }
      }
      await delay(STREAM_POLL_MS);
    }

    if (!closed) {
      res.end();
    }
  }
}

function writeEvent(res: ServerResponse, event: QaEvent): void {
  res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
}

function parseStreamRequest(body: unknown): StreamRequestBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(envelope('INVALID_BODY', 'request body must be an object'));
  }

  const record = body as Record<string, unknown>;
  const question = typeof record.question === 'string' ? record.question.trim() : '';
  const sessionId = typeof record.sessionId === 'string' ? record.sessionId.trim() : '';

  if (question.length === 0 || question.length > MAX_QUESTION_LENGTH) {
    throw new BadRequestException(
      envelope('INVALID_QUESTION', `question must be 1..${MAX_QUESTION_LENGTH} characters`),
    );
  }
  if (sessionId.length === 0 || sessionId.length > MAX_SESSION_ID_LENGTH) {
    throw new BadRequestException(
      envelope('INVALID_SESSION_ID', `sessionId must be 1..${MAX_SESSION_ID_LENGTH} characters`),
    );
  }

  return { question, sessionId };
}

function parseLastEventId(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return 0;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new BadRequestException(envelope('INVALID_LAST_EVENT_ID', 'Last-Event-ID must be >= 0'));
  }
  return parsed;
}

function envelope(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
