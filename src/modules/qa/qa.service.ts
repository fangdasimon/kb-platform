import { Inject, Injectable, Logger } from '@nestjs/common';

import { contentForLog } from '../../common/logging/pino-logger';
import { currentEntryPoint, currentRequestId } from '../../common/logging/request-context';
import { MetricsService } from '../../common/metrics/metrics.service';
import { AppConfigService } from '../../config/app-config.service';
import { CHAT_PROVIDER, type ChatProvider } from '../../infrastructure/model/chat-provider.port';
import { buildQaMessages } from '../../prompts/qa.prompt';
import { AclService } from '../acl/acl.service';
import type { UserAccess } from '../acl/acl.types';
import { AuditService } from '../audit/audit.service';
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
export const NO_PERMISSION_REPLY =
  '该内容可能属于你无权访问的文档，你暂无权限查看。如需访问，请联系知识管理员申请权限。';
export const INACTIVE_EMPLOYEE_REPLY =
  '你已离职或暂无权限使用企业知识助手。如为在职员工，请联系管理员完成组织架构同步。';

function isNoAnswerAnswer(text: string): boolean {
  return /制度中没有(找到)?规定|没有找到|未规定|没有相关/.test(text);
}

export function permissionDenialAnswer(titles: readonly string[]) {
  const named = [...new Set(titles)].filter((title) => title.trim().length > 0).slice(0, 2);
  return {
    answer:
      named.length > 0
        ? `该内容属于《${named.join('》《')}》，你暂无权限查看。如需访问，请联系知识管理员申请权限。`
        : NO_PERMISSION_REPLY,
    references: [],
  };
}

const NON_RETRIEVAL_REPLIES: Partial<Record<QueryIntent, string>> = {
  greeting: GREETING_REPLY,
  chitchat: GREETING_REPLY,
  follow_up: FOLLOW_UP_REPLY,
  out_of_scope: OUT_OF_SCOPE_REPLY,
};

export type QaOutcome =
  'answered' | 'no_answer' | 'permission_denied' | 'non_retrieval' | 'inactive';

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
  /** Resolved by the HTTP guard to avoid a duplicate employee/group lookup. */
  access?: UserAccess;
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
    private readonly acl: AclService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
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

    const startedAt = Date.now();
    let firstTokenAt: number | undefined;
    let searchMs: number | null = null;
    let rerankMs: number | null = null;
    let contextMs: number | null = null;
    let generationMs: number | null = null;
    let outcome: QaOutcome = 'answered';

    const access = request.access ?? (await this.acl.getUserAccessByUnionId(request.unionId));
    if (!access || access.status !== 'active') {
      // Unknown or left employees get a permission answer, not a 500 and not a
      // normal "no answer"; nothing is persisted for them.
      await this.audit.record({
        actorId: access?.employeeId ?? null,
        action: 'qa.answer',
        resourceType: 'knowledge_base',
        resourceId: this.config.qaKbId,
        result: 'denied',
        reason: access ? 'EMPLOYEE_INACTIVE' : 'EMPLOYEE_NOT_FOUND',
      });
      await onReferences([]);
      this.logAnswer({
        request,
        question,
        startedAt,
        outcome: 'inactive',
        firstTokenAt,
        searchMs,
        rerankMs,
        contextMs,
        generationMs,
        referenceCount: 0,
      });
      return { answer: INACTIVE_EMPLOYEE_REPLY, references: [] };
    }

    const conversationId = stableConversationId(
      `${request.channel}:${request.conversationKey}:${access.employeeId}`,
    );
    const history = await this.repository.findRecentMessages(conversationId, HISTORY_LIMIT);
    const understanding = await this.query.understand(question, history);
    const scope = this.acl.toRetrievalScope(access);

    let rendered: QaAnswer;

    if (!RETRIEVAL_INTENTS.has(understanding.intent)) {
      outcome = 'non_retrieval';
      rendered = {
        answer: NON_RETRIEVAL_REPLIES[understanding.intent] ?? GREETING_REPLY,
        references: [],
      };
      await onReferences([]);
    } else {
      const searchStartedAt = Date.now();
      const candidates =
        access.groups.length === 0
          ? []
          : await this.retrieval.hybridSearch(
              understanding.rewriteQuery,
              this.config.qaKbId,
              RETRIEVAL_CANDIDATE_LIMIT,
              scope,
            );
      searchMs = Date.now() - searchStartedAt;
      this.metrics.recordRetrieval(candidates.length > 0);

      if (candidates.length === 0) {
        // Empty scoped recall is either "nothing matches" or "the matching
        // document is not authorized". Probe metadata (never content) so the
        // denial can name the document without leaking it (SPEC §3.7).
        const denied = await this.retrieval.probeDeniedDocuments(
          understanding.rewriteQuery,
          this.config.qaKbId,
          scope,
        );
        if (denied.length > 0) {
          await this.audit.record({
            actorId: access.employeeId,
            action: 'qa.answer',
            resourceType: 'document',
            resourceId: denied[0]?.documentId ?? null,
            result: 'denied',
            reason: 'ACL_DENIED',
          });
        }
        outcome = denied.length > 0 ? 'permission_denied' : 'no_answer';
        rendered =
          denied.length > 0
            ? permissionDenialAnswer(denied.map((match) => match.title))
            : { answer: NO_ANSWER, references: [] };
        await onReferences([]);
      } else {
        const rerankStartedAt = Date.now();
        const reranked = await this.rerank.rerank(understanding.rewriteQuery, candidates, {
          topN: 10,
          minScore: RERANK_QA_MIN_SCORE,
          relativeFloor: true,
        });
        const selected = await this.mmr.select(reranked, { topN: ANSWER_TOP_K });
        rerankMs = Date.now() - rerankStartedAt;

        const contextStartedAt = Date.now();
        const contexts = await this.context.expand(selected, scope);
        contextMs = Date.now() - contextStartedAt;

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

        const generationStartedAt = Date.now();
        let raw = '';
        for await (const token of this.chat.stream(messages)) {
          firstTokenAt ??= Date.now();
          raw += token;
          await onToken(token);
        }
        generationMs = Date.now() - generationStartedAt;

        rendered = renderAnswer(raw, items);
        if (rendered.answer.length === 0) {
          throw new Error('chat returned an empty answer');
        }
        if (!/<ref\b/.test(raw) && !rendered.answer.includes('制度中没有规定')) {
          this.logger.warn('Model answer had no citation tags; attaching all retrieved sources');
        }

        // If the model could not answer from the authorized documents, but an
        // unauthorized document matches the query, say "no permission" instead
        // of "no such policy" (SPEC §3.7).
        if (isNoAnswerAnswer(rendered.answer)) {
          outcome = 'no_answer';
          const denied = await this.retrieval.probeDeniedDocuments(
            understanding.rewriteQuery,
            this.config.qaKbId,
            scope,
          );
          if (denied.length > 0) {
            outcome = 'permission_denied';
            await this.audit.record({
              actorId: access.employeeId,
              action: 'qa.answer',
              resourceType: 'document',
              resourceId: denied[0]?.documentId ?? null,
              result: 'denied',
              reason: 'ACL_DENIED',
            });
            rendered = permissionDenialAnswer(denied.map((match) => match.title));
            await onReferences([]);
          }
        }
      }
    }

    const exchange: SaveExchangeInput = {
      conversationId,
      employeeId: access.employeeId,
      channel: request.channel,
      question,
      answer: rendered.answer,
      references: rendered.references,
    };

    await this.repository.saveExchange(exchange);

    this.logAnswer({
      request,
      question,
      startedAt,
      outcome,
      firstTokenAt,
      searchMs,
      rerankMs,
      contextMs,
      generationMs,
      referenceCount: rendered.references.length,
    });

    return rendered;
  }

  private logAnswer(input: {
    request: QaRequest;
    question: string;
    startedAt: number;
    outcome: QaOutcome;
    firstTokenAt?: number;
    searchMs: number | null;
    rerankMs: number | null;
    contextMs: number | null;
    generationMs: number | null;
    referenceCount: number;
  }): void {
    const firstTokenMs =
      input.firstTokenAt === undefined ? null : input.firstTokenAt - input.startedAt;

    this.metrics.recordQaAnswer(input.outcome);
    this.metrics.recordQaStages({
      searchMs: input.searchMs,
      rerankMs: input.rerankMs,
      contextMs: input.contextMs,
      generationMs: input.generationMs,
    });
    if (firstTokenMs !== null) {
      this.metrics.recordFirstToken(input.request.channel, firstTokenMs);
    }

    this.logger.log(
      {
        event: 'qa_answer_completed',
        requestId: currentRequestId() ?? null,
        entryPoint: currentEntryPoint() ?? null,
        channel: input.request.channel,
        outcome: input.outcome,
        durationMs: Date.now() - input.startedAt,
        firstTokenMs,
        searchMs: input.searchMs,
        rerankMs: input.rerankMs,
        contextMs: input.contextMs,
        generationMs: input.generationMs,
        referenceCount: input.referenceCount,
        // Never log the question itself outside explicit local debugging.
        ...contentForLog(input.question, this.config.logFullContent),
      },
      'qa answer completed',
    );
  }
}
