export const QUERY_INTENTS = [
  'kb_search',
  'greeting',
  'chitchat',
  'follow_up',
  'summarize',
  'clarification',
  'out_of_scope',
] as const;

export type QueryIntent = (typeof QUERY_INTENTS)[number];

export interface QueryHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface QueryUnderstanding {
  rewriteQuery: string;
  intent: QueryIntent;
  keywords: string[];
}

export const RETRIEVAL_INTENTS: ReadonlySet<QueryIntent> = new Set([
  'kb_search',
  'clarification',
  'summarize',
]);

export function isQueryIntent(value: unknown): value is QueryIntent {
  return typeof value === 'string' && (QUERY_INTENTS as readonly string[]).includes(value);
}
