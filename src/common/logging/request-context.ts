import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/** Which entry point started the unit of work; stamped once and propagated. */
export type EntryPoint = 'http' | 'feishu' | 'worker' | 'cli' | 'test';

export interface RequestContext {
  requestId: string;
  entryPoint: EntryPoint;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const REQUEST_ID_HEADER = 'x-request-id';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function runWithRequestContext<T>(context: RequestContext, operation: () => T): T {
  return storage.run(context, operation);
}

export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

export function currentEntryPoint(): EntryPoint | undefined {
  return storage.getStore()?.entryPoint;
}

export function newRequestId(): string {
  return randomUUID();
}

/** Inbound ids are echoed only when they are short and injection-free. */
export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}
