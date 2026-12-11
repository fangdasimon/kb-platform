import {
  captureException as sentryCaptureException,
  flush as sentryFlush,
  init as sentryInit,
  withScope,
} from '@sentry/node';

import type { EntryPoint } from './request-context';

export interface SentryInitOptions {
  dsn?: string;
  environment: string;
  release?: string;
}

export interface SentryCaptureContext {
  requestId?: string;
  entryPoint?: EntryPoint;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

let enabled = false;

/**
 * Sentry is opt-in: without SENTRY_DSN nothing is initialised and no event can
 * leave the process. Local tests exercise the gate, not a real transport.
 */
export function initSentry(options: SentryInitOptions): boolean {
  if (!options.dsn) {
    enabled = false;
    return false;
  }

  sentryInit({
    dsn: options.dsn,
    environment: options.environment,
    release: options.release,
    // Sentry v11 replaced sendDefaultPii with per-source collection flags.
    // Nothing about the request, identity or model content may leave the box.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
    },
    tracesSampleRate: 0,
    beforeSend: (event) =>
      scrubSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event,
  });
  enabled = true;
  return true;
}

export function isSentryEnabled(): boolean {
  return enabled;
}

export function captureException(error: unknown, context?: SentryCaptureContext): void {
  if (!enabled) {
    return;
  }

  withScope((scope) => {
    if (context?.requestId) {
      scope.setTag('request_id', context.requestId);
    }
    if (context?.entryPoint) {
      scope.setTag('entry_point', context.entryPoint);
    }
    for (const [key, value] of Object.entries(context?.tags ?? {})) {
      scope.setTag(key, value);
    }
    if (context?.extra) {
      scope.setExtras(context.extra);
    }
    sentryCaptureException(error);
  });
}

export async function flushSentry(timeoutMs = 2_000): Promise<void> {
  if (!enabled) {
    return;
  }
  await sentryFlush(timeoutMs);
}

/** Test hook: the next init decides whether Sentry is active again. */
export function resetSentryForTests(): void {
  enabled = false;
}

/**
 * Request payloads, identities and breadcrumb content can carry questions or
 * credentials; only the exception, tags and explicitly safe extras leave.
 */
export function scrubSentryEvent(event: Record<string, unknown>): Record<string, unknown> {
  const scrubbed = { ...event };
  delete scrubbed.request;
  delete scrubbed.user;
  delete scrubbed.breadcrumbs;
  return scrubbed;
}
