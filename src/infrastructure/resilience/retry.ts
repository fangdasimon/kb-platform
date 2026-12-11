export interface RetryAttemptInfo {
  attempt: number;
  delayMs: number;
  error: unknown;
}

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  shouldRetry?: (error: unknown) => boolean;
  onRetry?: (info: RetryAttemptInfo) => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/**
 * Bounded exponential backoff with jitter. Only used for idempotent calls;
 * `shouldRetry` keeps 4xx (except 408/429) out of the retry loop.
 */
export async function retryWithBackoff<T>(
  operation: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {
    throw new Error('maxAttempts must be an integer >= 1');
  }
  if (!Number.isFinite(options.baseDelayMs) || options.baseDelayMs < 0) {
    throw new Error('baseDelayMs must be a finite number >= 0');
  }

  const maxDelayMs = options.maxDelayMs ?? options.baseDelayMs * 8;
  const jitterRatio = options.jitterRatio ?? 0.2;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const retryable = options.shouldRetry?.(error) ?? true;
      if (!retryable || attempt >= options.maxAttempts) {
        throw error;
      }

      const exponential = Math.min(options.baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      const jittered = Math.round(exponential * (1 + jitterRatio * (random() * 2 - 1)));
      const hinted = retryAfterMs(error);
      // The cap is absolute: jitter and Retry-After cannot push a synchronous
      // request past it (a 1h Retry-After must not sleep an hour).
      const delayMs = Math.min(maxDelayMs, Math.max(0, Math.max(jittered, hinted ?? 0)));

      options.onRetry?.({ attempt, delayMs, error });
      await sleep(delayMs);
    }
  }
}

function retryAfterMs(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const value = (error as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function defaultSleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}
