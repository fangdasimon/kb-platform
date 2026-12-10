export const QA_REPOSITORY = Symbol('QA_REPOSITORY');

export interface EmployeeIdentity {
  id: string;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface QaReference {
  chunkId: string;
  /** All hit chunks merged into the cited context; absent on pre-T-029 rows. */
  chunkIds?: string[];
  documentId: string;
  title: string;
  /** Ranking score at answer time (rerank score when available, otherwise RRF), not cosine similarity. */
  similarity: number;
}

export interface SaveExchangeInput {
  conversationId: string;
  employeeId: string;
  channel: string;
  question: string;
  answer: string;
  references: QaReference[];
}

export interface QaRepository {
  findActiveEmployeeByUnionId(unionId: string): Promise<EmployeeIdentity | null>;
  findRecentMessages(conversationId: string, limit: number): Promise<ConversationMessage[]>;
  saveExchange(input: SaveExchangeInput): Promise<void>;
}
