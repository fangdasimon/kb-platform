import type { MetricsService, ModelEndpoint } from '../../common/metrics/metrics.service';
import { CircuitBreaker, CircuitOpenError } from './circuit-breaker';
import { retryWithBackoff } from './retry';
import { Semaphore, SemaphoreTimeoutError } from './semaphore';

export const MODEL_HTTP_CLIENT = Symbol('MODEL_HTTP_CLIENT');

export class ModelHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly retryable: boolean,
    public readonly retryAfterMs: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'ModelHttpError';
  }
}

export interface ModelHttpClientOptions {
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  /** Max concurrent calls per endpoint; excess calls queue instead of hammering. */
  maxConcurrency: number;
  /** How long a call may wait for a slot before failing fast. */
  queueTimeoutMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

export interface ModelRequestOptions {
  timeoutMs: number;
  /** Per-call override, used by rerank so its own retry loop does not stack. */
  maxAttempts?: number;
}

/**
 * One client for all model-gateway calls: per-attempt timeout, bounded retries
 * with backoff/jitter, and a circuit breaker per endpoint. The breaker counts
 * the request after retries, so recovered retries do not trip it.
 */
export class ModelHttpClient {
  private readonly breakers: Record<ModelEndpoint, CircuitBreaker>;
  private readonly semaphores: Record<ModelEndpoint, Semaphore>;
  private readonly fetchImpl: typeof fetch;
  private readonly queueTimeoutMs: number;

  constructor(
    options: ModelHttpClientOptions,
    private readonly metrics: MetricsService,
  ) {
    // Resolve global fetch at call time so tests can stub it after construction.
    this.fetchImpl =
      options.fetchImpl ??
      (((url: string, init?: RequestInit) => fetch(url, init)) as typeof fetch);
    const makeBreaker = (): CircuitBreaker =>
      new CircuitBreaker({
        failureThreshold: options.circuitFailureThreshold,
        cooldownMs: options.circuitCooldownMs,
        now: options.now,
        // 4xx client errors mean the gateway is reachable; local queue
        // saturation is our own backpressure. A 429 is quota pressure, not an
        // outage: retry it, but do not black out the endpoint for 30s.
        isFailure: (error) => {
          if (error instanceof SemaphoreTimeoutError) {
            return false;
          }
          if (error instanceof ModelHttpError) {
            return error.retryable && error.status !== 429;
          }
          return true;
        },
      });
    this.breakers = {
      chat: makeBreaker(),
      embedding: makeBreaker(),
      rerank: makeBreaker(),
    };
    this.semaphores = {
      chat: new Semaphore(options.maxConcurrency),
      embedding: new Semaphore(options.maxConcurrency),
      rerank: new Semaphore(options.maxConcurrency),
    };
    this.queueTimeoutMs = options.queueTimeoutMs;
    this.retryOptions = {
      maxAttempts: options.maxAttempts,
      baseDelayMs: options.retryBaseMs,
      maxDelayMs: options.retryMaxMs,
      jitterRatio: 0.2,
      sleep: options.sleep,
      random: options.random,
    };
  }

  private readonly retryOptions: {
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
    jitterRatio: number;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  };

  getCircuitState(endpoint: ModelEndpoint): string {
    return this.breakers[endpoint].getState();
  }

  async request(
    endpoint: ModelEndpoint,
    url: string,
    init: Omit<RequestInit, 'signal'>,
    options: ModelRequestOptions,
  ): Promise<Response> {
    const startedAt = Date.now();

    try {
      const response = await this.breakers[endpoint].execute(() =>
        retryWithBackoff(
          async () => {
            const waitStartedAt = Date.now();
            const release = await this.semaphores[endpoint].acquire(this.queueTimeoutMs);
            this.metrics.recordModelQueueWait(endpoint, Date.now() - waitStartedAt);
            this.metrics.incModelInFlight(endpoint);
            try {
              const response = await this.fetchImpl(url, {
                ...init,
                signal: AbortSignal.timeout(options.timeoutMs),
              });
              if (response.ok) {
                return response;
              }
              throw new ModelHttpError(
                response.status,
                isRetryableStatus(response.status),
                parseRetryAfter(response.headers?.get?.('retry-after') ?? null),
                `model request failed with status ${response.status}`,
              );
            } finally {
              this.metrics.decModelInFlight(endpoint);
              release();
            }
          },
          {
            ...this.retryOptions,
            maxAttempts: options.maxAttempts ?? this.retryOptions.maxAttempts,
            shouldRetry: (error) =>
              !(error instanceof SemaphoreTimeoutError) &&
              (!(error instanceof ModelHttpError) || error.retryable),
            onRetry: () => {
              this.metrics.recordModelRetry(endpoint);
            },
          },
        ),
      );

      this.metrics.recordModelRequest(endpoint, 'success', Date.now() - startedAt);
      return response;
    } catch (error) {
      this.metrics.recordModelFailure(endpoint, failureStatus(error));
      this.metrics.recordModelRequest(
        endpoint,
        error instanceof CircuitOpenError ? 'circuit_open' : 'error',
        Date.now() - startedAt,
      );
      throw error;
    }
  }
}

function failureStatus(error: unknown): string {
  if (error instanceof ModelHttpError) {
    return String(error.status);
  }
  if (error instanceof CircuitOpenError) {
    return 'circuit_open';
  }
  if (error instanceof SemaphoreTimeoutError) {
    return 'queue_timeout';
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return 'timeout';
  }
  return 'network';
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) {
    return null;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1_000);
  }

  const date = Date.parse(value);
  if (Number.isNaN(date)) {
    return null;
  }
  return Math.max(0, date - Date.now());
}
