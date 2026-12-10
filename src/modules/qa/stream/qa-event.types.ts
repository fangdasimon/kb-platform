export const QA_EVENT_STORE = Symbol('QA_EVENT_STORE');

export type QaEventType = 'references' | 'answer' | 'complete' | 'error';

export interface QaEvent {
  /** 1-based sequence within one message stream. */
  id: number;
  type: QaEventType;
  data: unknown;
}

export interface QaEventStore {
  /** Registers the stream and its owner before generation starts so replay never races it. */
  register(messageId: string, ownerEmployeeId: string): Promise<void>;
  /** Owner employee id; null when the stream expired or was never registered. */
  getOwner(messageId: string): Promise<string | null>;
  exists(messageId: string): Promise<boolean>;
  append(messageId: string, type: QaEventType, data: unknown): Promise<QaEvent>;
  list(messageId: string, afterId?: number): Promise<QaEvent[]>;
}
