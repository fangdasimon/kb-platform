import { Inject, Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { CHAT_PROVIDER, type ChatProvider } from '../../infrastructure/model/chat-provider.port';
import { buildQaMessages } from '../../prompts/qa.prompt';
import { RetrievalService } from '../retrieval/retrieval.service';
import { type QaAnswer, renderAnswer } from './answer-renderer';
import { stableConversationId } from './conversation-id';
import { QA_REPOSITORY, type QaRepository, type SaveExchangeInput } from './qa.repository';

const MAX_QUESTION_LENGTH = 1000;
const TOP_K = 3;
export const NO_ANSWER = '制度中没有找到相关规定。建议换个问法，或联系人力资源部确认。';

export class UnknownEmployeeError extends Error {
  constructor() {
    super('employee is not active or not found');
    this.name = 'UnknownEmployeeError';
  }
}

export interface QaRequest {
  unionId: string;
  channel: string;
  conversationKey: string;
  question: string;
}

export type TokenListener = (token: string) => void | Promise<void>;

@Injectable()
export class QaService {
  private readonly logger = new Logger(QaService.name);

  constructor(
    @Inject(QA_REPOSITORY) private readonly repository: QaRepository,
    private readonly retrieval: RetrievalService,
    @Inject(CHAT_PROVIDER) private readonly chat: ChatProvider,
    private readonly config: AppConfigService,
  ) {}

  async answer(request: QaRequest, onToken: TokenListener = () => undefined): Promise<QaAnswer> {
    const question = request.question.trim();

    if (question.length === 0) {
      throw new Error('question is empty');
    }
    if (question.length > MAX_QUESTION_LENGTH) {
      throw new Error(`question exceeds ${MAX_QUESTION_LENGTH} characters`);
    }
    if (!request.channel || !request.conversationKey || !request.unionId) {
      throw new Error('channel, conversationKey and unionId are required');
    }

    const employee = await this.repository.findActiveEmployeeByUnionId(request.unionId);
    if (!employee) {
      throw new UnknownEmployeeError();
    }

    const results = await this.retrieval.search(question, this.config.qaKbId, TOP_K);
    let rendered: QaAnswer;

    if (results.length === 0) {
      rendered = { answer: NO_ANSWER, references: [] };
    } else {
      const messages = buildQaMessages(
        question,
        results.map((result) => ({
          title: result.documentTitle,
          content: result.content,
        })),
      );

      let raw = '';
      for await (const token of this.chat.stream(messages)) {
        raw += token;
        await onToken(token);
      }

      rendered = renderAnswer(raw, results);
      if (rendered.answer.length === 0) {
        throw new Error('chat returned an empty answer');
      }
      if (!/<ref\b/.test(raw) && !rendered.answer.includes('制度中没有规定')) {
        this.logger.warn('Model answer had no citation tags; attaching all retrieved sources');
      }
    }

    const exchange: SaveExchangeInput = {
      conversationId: stableConversationId(
        `${request.channel}:${request.conversationKey}:${employee.id}`,
      ),
      employeeId: employee.id,
      channel: request.channel,
      question,
      answer: rendered.answer,
      references: rendered.references,
    };

    await this.repository.saveExchange(exchange);

    return rendered;
  }
}
