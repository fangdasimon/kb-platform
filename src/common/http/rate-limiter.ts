export type RateLimitScope = 'identity' | 'global';

export interface RateLimitDecision {
  allowed: boolean;
  scope: RateLimitScope;
  retryAfterMs: number;
}

export interface RateLimiterOptions {
  /** Sustained requests per minute for one identity. */
  perMinute: number;
  /** Burst size for one identity (token bucket capacity). */
  burst: number;
  /** Global sustained cap across all identities. */
  globalPerMinute: number;
  now?: () => number;
  /** Upper bound on tracked identities; oldest keys are evicted first. */
  maxKeys?: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

/**
 * In-memory token bucket per identity plus a global bucket. Single-instance
 * deployment (PLAN) makes process-local state sufficient; a multi-replica
 * deployment must move this to Redis.
 */
export class RateLimiter {
  private readonly perMs: number;
  private readonly burst: number;
  private readonly globalPerMs: number;
  private readonly globalCapacity: number;
  private readonly now: () => number;
  private readonly maxKeys: number;
  private readonly buckets = new Map<string, Bucket>();
  private readonly globalBucket: Bucket;

  constructor(options: RateLimiterOptions) {
    if (!Number.isFinite(options.perMinute) || options.perMinute <= 0) {
      throw new Error('perMinute must be a finite number > 0');
    }
    if (!Number.isInteger(options.burst) || options.burst < 1) {
      throw new Error('burst must be an integer >= 1');
    }
    if (!Number.isFinite(options.globalPerMinute) || options.globalPerMinute <= 0) {
      throw new Error('globalPerMinute must be a finite number > 0');
    }

    this.perMs = options.perMinute / 60_000;
    this.burst = options.burst;
    this.globalPerMs = options.globalPerMinute / 60_000;
    this.globalCapacity = Math.max(options.burst, Math.ceil(options.globalPerMinute / 60));
    this.now = options.now ?? Date.now;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.globalBucket = { tokens: this.globalCapacity, updatedAt: this.now() };
  }

  check(key: string): RateLimitDecision {
    return this.checkMany([key]);
  }

  /**
   * Checks several buckets for one request (e.g. session + peer IP) and
   * consumes exactly one global token when all of them allow it. Rejected
   * requests consume nothing.
   */
  checkMany(keys: string[]): RateLimitDecision {
    const unique = [...new Set(keys)];
    if (unique.length === 0) {
      return { allowed: true, scope: 'identity', retryAfterMs: 0 };
    }

    const now = this.now();
    const buckets = unique.map((key) => this.bucketFor(key));
    for (const bucket of buckets) {
      refill(bucket, now, this.perMs, this.burst);
    }
    refill(this.globalBucket, now, this.globalPerMs, this.globalCapacity);

    for (const bucket of buckets) {
      if (bucket.tokens < 1) {
        return {
          allowed: false,
          scope: 'identity',
          retryAfterMs: retryAfter(bucket.tokens, this.perMs),
        };
      }
    }
    if (this.globalBucket.tokens < 1) {
      return {
        allowed: false,
        scope: 'global',
        retryAfterMs: retryAfter(this.globalBucket.tokens, this.globalPerMs),
      };
    }

    for (const bucket of buckets) {
      bucket.tokens -= 1;
    }
    this.globalBucket.tokens -= 1;
    return { allowed: true, scope: 'identity', retryAfterMs: 0 };
  }

  private bucketFor(key: string): Bucket {
    const existing = this.buckets.get(key);
    if (existing) {
      return existing;
    }

    if (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined && oldest !== key) {
        this.buckets.delete(oldest);
      }
    }

    const bucket: Bucket = { tokens: this.burst, updatedAt: this.now() };
    this.buckets.set(key, bucket);
    return bucket;
  }
}

function refill(bucket: Bucket, now: number, perMs: number, capacity: number): void {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * perMs);
  bucket.updatedAt = now;
}

function retryAfter(tokens: number, perMs: number): number {
  return Math.max(1, Math.ceil((1 - tokens) / perMs));
}
