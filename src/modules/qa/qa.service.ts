import { Inject, Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { CHAT_PROVIDER, type ChatProvider } from '../../infrastructure/model/chat-provider.port';
import { buildQaMessages } from '../../prompts/qa.prompt';
import type { VectorSearchResult } from '../retrieval/retrieval.repository';
import { RetrievalService } from '../retrieval/retrieval.service';
import { stableConversationId } from './conversation-id';
import {
  QA_REPOSITORY,
  type QaReference,
  type QaRepository,
  type SaveExchangeInput,
} from './qa.repository';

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

export interface QaAnswer {
  answer: string;
  references: QaReference[];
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

function renderAnswer(raw: string, results: VectorSearchResult[]): QaAnswer {
  const references: QaReference[] = [];
  const displayIndexes = new Map<number, number>();

  let answer = raw.replace(/<ref\s+id="c(\d+)"\s*\/>/g, (_match, alias: string) => {
    const index = Number(alias) - 1;
    const result = results[index];
    if (!result) {
      return '';
    }

    let displayIndex = displayIndexes.get(index);
    if (displayIndex === undefined) {
      displayIndex = references.length + 1;
      displayIndexes.set(index, displayIndex);
      references.push({
        chunkId: result.chunkId,
        documentId: result.documentId,
        title: result.documentTitle,
        similarity: result.similarity,
      });
    }

    return `[${displayIndex}]`;
  });

  answer = answer
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/g, '')
    .replace(/<ref\b[^>]*\/>/g, '')
    .replace(/<\/?ref\b[^>]*>/g, '')
    .trim();

  const cited = references.length > 0;
  if (!cited && answer.length > 0 && !answer.includes('制度中没有规定')) {
    references.push(
      ...results.map((result) => ({
        chunkId: result.chunkId,
        documentId: result.documentId,
        title: result.documentTitle,
        similarity: result.similarity,
      })),
    );
  }

  if (references.length > 0) {
    const sources = references.map((reference, index) => `${index + 1}. 《${reference.title}》`);
    const label = cited ? '参考资料' : '参考资料（检索命中）';
    answer = `${answer}\n\n${label}：\n${sources.join('\n')}`;
  }

  return { answer, references };
}
