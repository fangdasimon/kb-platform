import { Inject, Injectable, Logger } from '@nestjs/common';

import { CHAT_PROVIDER, type ChatProvider } from '../../infrastructure/model/chat-provider.port';
import { buildQueryRewriteMessages } from '../../prompts/query-rewrite.prompt';
import {
  isQueryIntent,
  type QueryHistoryMessage,
  type QueryUnderstanding,
  RETRIEVAL_INTENTS,
} from './query.types';

const MAX_QUESTION_LENGTH = 1000;
const MAX_REWRITE_LENGTH = 500;
const MAX_KEYWORDS = 10;
const COMPLETE_OPTIONS = { temperature: 0, maxTokens: 300 } as const;
const DOC_CODE_PATTERN = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{3}\b/;

/**
 * Turns a colloquial question into a retrieval query plus intent. Every failure
 * path falls back to the original question with `kb_search`, because retrieving
 * the user's own words is safer than refusing to answer.
 */
@Injectable()
export class QueryService {
  private readonly logger = new Logger(QueryService.name);

  constructor(@Inject(CHAT_PROVIDER) private readonly chat: ChatProvider) {}

  async understand(
    question: string,
    history: QueryHistoryMessage[] = [],
  ): Promise<QueryUnderstanding> {
    const trimmed = question.trim();

    if (trimmed.length === 0) {
      throw new Error('question is empty');
    }
    if (trimmed.length > MAX_QUESTION_LENGTH) {
      throw new Error(`question exceeds ${MAX_QUESTION_LENGTH} characters`);
    }

    try {
      const raw = await this.chat.complete(
        buildQueryRewriteMessages(trimmed, history),
        COMPLETE_OPTIONS,
      );
      const understanding = parseUnderstanding(raw, trimmed);
      // A question that names a document code is a lookup, even if the model
      // labels it out_of_scope. Retrieval is the safe fallback for codes.
      if (!RETRIEVAL_INTENTS.has(understanding.intent) && DOC_CODE_PATTERN.test(trimmed)) {
        return { ...understanding, rewriteQuery: trimmed, intent: 'kb_search' };
      }
      return understanding;
    } catch (error) {
      // Never log the question content: logs must not carry document or user
      // text (SPEC §6). The fallback keeps the pipeline usable when the model
      // gateway is down or returns malformed JSON.
      this.logger.warn(
        `Query understanding failed, falling back to the original question: ${errorMessage(error)}`,
      );
      return { rewriteQuery: trimmed, intent: 'kb_search', keywords: [] };
    }
  }
}

function parseUnderstanding(raw: string, original: string): QueryUnderstanding {
  const json = extractJsonObject(raw);
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    // Never surface the SyntaxError message: Node includes a snippet of the
    // model output, which may echo the user's question (SPEC §6).
    throw new Error('query understanding returned malformed JSON');
  }

  if (!isRecord(parsed)) {
    throw new Error('query understanding is not a JSON object');
  }

  const intent: unknown = parsed.intent;
  if (!isQueryIntent(intent)) {
    throw new Error('query understanding returned an unknown intent');
  }

  // A valid intent must survive an empty rewrite: greetings and out-of-scope
  // questions legitimately have nothing to search for. Only the rewrite falls
  // back to the original question.
  const rewrite = typeof parsed.rewrite_query === 'string' ? parsed.rewrite_query.trim() : '';

  return {
    rewriteQuery: (rewrite.length > 0 ? rewrite : original).slice(0, MAX_REWRITE_LENGTH),
    intent,
    keywords: normalizeKeywords(parsed.keywords),
  };
}

function extractJsonObject(raw: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)?.[1]?.trim();
  const candidate = fenced && fenced.length > 0 ? fenced : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');

  if (start === -1 || end <= start) {
    throw new Error('query understanding returned no JSON object');
  }

  return candidate.slice(start, end + 1);
}

function normalizeKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const keywords: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      continue;
    }
    const keyword = item.trim();
    if (keyword.length > 0 && !keywords.includes(keyword)) {
      keywords.push(keyword);
    }
    if (keywords.length === MAX_KEYWORDS) {
      break;
    }
  }

  return keywords;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
