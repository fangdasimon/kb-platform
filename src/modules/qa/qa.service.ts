import { Inject, Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { CHAT_PROVIDER, type ChatProvider } from '../../infrastructure/model/chat-provider.port';
import { buildQaMessages } from '../../prompts/qa.prompt';
import { buildContextItems } from '../context/context-bundle';
import { QueryService } from '../query/query.service';
import { type QueryIntent, RETRIEVAL_INTENTS } from '../query/query.types';
import { ContextService } from '../retrieval/context.service';
import { MmrService } from '../retrieval/mmr.service';
import { RerankService } from '../retrieval/rerank.service';
import { RetrievalService } from '../retrieval/retrieval.service';
import { type QaAnswer, renderAnswer, toQaReferences } from './answer-renderer';
import { stableConversationId } from './conversation-id';
import {
  QA_REPOSITORY,
  type QaReference,
  type QaRepository,
  type SaveExchangeInput,
} from './qa.repository';

const MAX_QUESTION_LENGTH = 1000;
const RETRIEVAL_CANDIDATE_LIMIT = 10;
const ANSWER_TOP_K = 4;
const RERANK_QA_MIN_SCORE = 0.2;
const HISTORY_LIMIT = 6;
export const NO_ANSWER = '制度中没有找到相关规定。建议换个问法，或联系人力资源部确认。';
export const GREETING_REPLY =
  '你好！我是企业制度问答助手，可以问我公司制度、流程和规定方面的问题。';
export const FOLLOW_UP_REPLY = '如果还想了解其他制度，可以直接告诉我具体问题，我来帮你查。';
export const OUT_OF_SCOPE_REPLY = '我只能回答公司制度、流程和规定相关的问题，暂不提供其他服务。';

const NON_RETRIEVAL_REPLIES: Partial<Record<QueryIntent, string>> = {
  greeting: GREETING_REPLY,
  chitchat: GREETING_REPLY,
  follow_up: FOLLOW_UP_REPLY,
  out_of_scope: OUT_OF_SCOPE_REPLY,
};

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
export type ReferencesListener = (references: QaReference[]) => void | Promise<void>;

@Injectable()
export class QaService {
  private readonly logger = new Logger(QaService.name);

  constructor(
    @Inject(QA_REPOSITORY) private readonly repository: QaRepository,
    private readonly retrieval: RetrievalService,
    @Inject(CHAT_PROVIDER) private readonly chat: ChatProvider,
    private readonly query: QueryService,
    private readonly rerank: RerankService,
    private readonly mmr: MmrService,
    private readonly context: ContextService,
    private readonly config: AppConfigService,
  ) {}

  async answer(
    request: QaRequest,
    onToken: TokenListener = () => undefined,
    onReferences: ReferencesListener = () => undefined,
  ): Promise<QaAnswer> {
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

    const conversationId = stableConversationId(
      `${request.channel}:${request.conversationKey}:${employee.id}`,
    );
    const history = await this.repository.findRecentMessages(conversationId, HISTORY_LIMIT);
    const understanding = await this.query.understand(question, history);

    let rendered: QaAnswer;

    if (!RETRIEVAL_INTENTS.has(understanding.intent)) {
      rendered = {
        answer: NON_RETRIEVAL_REPLIES[understanding.intent] ?? GREETING_REPLY,
        references: [],
      };
      await onReferences([]);
    } else {
      const candidates = await this.retrieval.hybridSearch(
        understanding.rewriteQuery,
        this.config.qaKbId,
        RETRIEVAL_CANDIDATE_LIMIT,
      );

      if (candidates.length === 0) {
        rendered = { answer: NO_ANSWER, references: [] };
        await onReferences([]);
      } else {
        const reranked = await this.rerank.rerank(understanding.rewriteQuery, candidates, {
          topN: 10,
          minScore: RERANK_QA_MIN_SCORE,
          relativeFloor: true,
        });
        const selected = await this.mmr.select(reranked, { topN: ANSWER_TOP_K });
        const contexts = await this.context.expand(selected);
        const items = buildContextItems(contexts);
        await onReferences(toQaReferences(items));
        const messages = buildQaMessages(
          question,
          items.map((item) => ({
            alias: item.alias,
            title: item.documentTitle,
            content: item.content,
          })),
        );

        let raw = '';
        for await (const token of this.chat.stream(messages)) {
          raw += token;
          await onToken(token);
        }

        rendered = renderAnswer(raw, items);
        if (rendered.answer.length === 0) {
          throw new Error('chat returned an empty answer');
        }
        if (!/<ref\b/.test(raw) && !rendered.answer.includes('制度中没有规定')) {
          this.logger.warn('Model answer had no citation tags; attaching all retrieved sources');
        }
      }
    }

    const exchange: SaveExchangeInput = {
      conversationId,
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
