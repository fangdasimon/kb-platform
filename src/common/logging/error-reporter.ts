import type { EntryPoint } from './request-context';

export interface ErrorReportContext {
  requestId?: string;
  entryPoint?: EntryPoint;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

/** Error sink used by the HTTP filter and background workers. */
export interface ErrorReporter {
  capture(error: unknown, context?: ErrorReportContext): void;
  flush?(): Promise<void>;
}
