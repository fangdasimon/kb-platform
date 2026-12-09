export const QA_REPOSITORY = Symbol('QA_REPOSITORY');

export interface EmployeeIdentity {
  id: string;
}

export interface QaReference {
  chunkId: string;
  documentId: string;
  title: string;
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
  saveExchange(input: SaveExchangeInput): Promise<void>;
}
