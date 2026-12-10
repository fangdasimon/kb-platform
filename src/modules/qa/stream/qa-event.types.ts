export const QA_EVENT_STORE = Symbol('QA_EVENT_STORE');

export type QaEventType = 'references' | 'answer' | 'complete' | 'error';

export interface QaEvent {
  /** 1-based sequence within one message stream. */
  id: number;
  type: QaEventType;
  data: unknown;
}

export interface QaEventStore {
  append(messageId: string, type: QaEventType, data: unknown): Promise<QaEvent>;
  list(messageId: string, afterId?: number): Promise<QaEvent[]>;
}
