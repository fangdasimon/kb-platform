import { csrfHeaders } from '../auth/session';
import { ApiError, notifyUnauthorized } from './client';

export interface QaReference {
  chunkId: string;
  documentId: string;
  title: string;
  similarity: number;
}

export interface QaComplete {
  messageId: string;
  answer: string;
  references: QaReference[];
}

export interface QaStreamHandlers {
  onAnswer?: (text: string) => void;
  onReferences?: (references: QaReference[]) => void;
  onComplete?: (complete: QaComplete) => void;
}

export class QaStreamError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'QaStreamError';
  }
}

interface StreamRequest {
  question: string;
  sessionId: string;
}

interface ErrorEnvelope {
  error?: { code?: string; message?: string };
}

/**
 * Streams one answer from POST /qa/stream. The server emits SSE frames:
 * `references`, repeated `answer` tokens, then `complete` or `error`.
 */
export async function streamQuestion(
  input: StreamRequest,
  handlers: QaStreamHandlers,
  signal?: AbortSignal,
): Promise<{ answer: string; references: QaReference[] }> {
  const response = await fetch('/qa/stream', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...csrfHeaders() },
    body: JSON.stringify(input),
    signal,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ErrorEnvelope;
    const error = new ApiError(
      response.status,
      body.error?.code ?? 'HTTP_ERROR',
      body.error?.message ?? `request failed with ${response.status}`,
    );
    notifyUnauthorized(error);
    throw error;
  }
  if (!response.body) {
    throw new ApiError(500, 'STREAM_UNAVAILABLE', 'stream is not available');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let answer = '';
  let references: QaReference[] = [];
  let streamError: QaStreamError | null = null;

  const dispatch = (frame: string): void => {
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) {
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(dataLines.join('\n'));
    } catch {
      return;
    }

    if (event === 'answer' && isAnswerToken(data)) {
      answer += data.text;
      handlers.onAnswer?.(data.text);
      return;
    }
    if (event === 'references' && Array.isArray(data)) {
      references = data as QaReference[];
      handlers.onReferences?.(references);
      return;
    }
    if (event === 'complete' && isComplete(data)) {
      answer = data.answer;
      references = data.references;
      handlers.onComplete?.(data);
      return;
    }
    if (event === 'error' && isStreamError(data)) {
      streamError = new QaStreamError(data.code, data.message);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let separator = /\r?\n\r?\n/.exec(buffer);
    while (separator?.index !== undefined) {
      dispatch(buffer.slice(0, separator.index));
      buffer = buffer.slice(separator.index + separator[0].length);
      separator = /\r?\n\r?\n/.exec(buffer);
    }
  }
  if (buffer.trim().length > 0) {
    dispatch(buffer);
  }
  if (streamError) {
    throw streamError;
  }
  return { answer, references };
}

function isAnswerToken(value: unknown): value is { text: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { text?: unknown }).text === 'string'
  );
}

function isComplete(value: unknown): value is QaComplete {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { answer?: unknown }).answer === 'string' &&
    Array.isArray((value as { references?: unknown }).references)
  );
}

function isStreamError(value: unknown): value is { code: string; message: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}
