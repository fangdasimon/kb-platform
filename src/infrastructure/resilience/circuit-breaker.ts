export type CircuitState = 'closed' | 'open' | 'half_open';

export class CircuitOpenError extends Error {
  constructor(public readonly retryAfterMs: number) {
    super(`circuit is open; retry after ${retryAfterMs}ms`);
    this.name = 'CircuitOpenError';
  }
}

export interface CircuitBreakerOptions {
  failureThreshold: number;
  cooldownMs: number;
  now?: () => number;
  /** Client errors (4xx) should not open the breaker. */
  isFailure?: (error: unknown) => boolean;
}

/**
 * Classic three-state breaker. Failure counting happens once per unit of work
 * (after its own retries), so a retry that succeeds never opens the circuit.
 */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount = 0;
  private openUntil = 0;
  private probeInFlight = false;

  private readonly now: () => number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly isFailure: (error: unknown) => boolean;

  constructor(options: CircuitBreakerOptions) {
    if (!Number.isInteger(options.failureThreshold) || options.failureThreshold < 1) {
      throw new Error('failureThreshold must be an integer >= 1');
    }
    if (!Number.isFinite(options.cooldownMs) || options.cooldownMs < 0) {
      throw new Error('cooldownMs must be a finite number >= 0');
    }
    this.failureThreshold = options.failureThreshold;
    this.cooldownMs = options.cooldownMs;
    this.now = options.now ?? Date.now;
    this.isFailure = options.isFailure ?? (() => true);
  }

  getState(): CircuitState {
    return this.state;
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    const now = this.now();
    if (this.state === 'open') {
      if (now < this.openUntil) {
        throw new CircuitOpenError(this.openUntil - now);
      }
      this.state = 'half_open';
      this.probeInFlight = false;
    }

    const halfOpenAttempt = this.state === 'half_open';
    if (halfOpenAttempt) {
      if (this.probeInFlight) {
        throw new CircuitOpenError(Math.max(1, this.openUntil - now));
      }
      this.probeInFlight = true;
    }

    try {
      const result = await operation();
      if (halfOpenAttempt) {
        if (this.state === 'half_open') {
          this.state = 'closed';
          this.failureCount = 0;
          this.probeInFlight = false;
        }
      } else if (this.state === 'closed') {
        // A success only resets an accumulated streak; it must never close a
        // circuit that another in-flight request opened.
        this.failureCount = 0;
      }
      return result;
    } catch (error) {
      const counted = this.isFailure(error);

      if (halfOpenAttempt) {
        this.probeInFlight = false;
        if (this.state === 'half_open') {
          if (counted) {
            // Cooldown starts when the failure happens, not when the request
            // started: a 60s model timeout must not expire its own cooldown.
            this.trip(this.now());
          } else {
            // The endpoint answered (with a client error), so it is reachable.
            this.state = 'closed';
            this.failureCount = 0;
          }
        }
      } else if (this.state === 'closed' && counted) {
        this.failureCount += 1;
        if (this.failureCount >= this.failureThreshold) {
          this.trip(this.now());
        }
      }

      throw error;
    }
  }

  private trip(now: number): void {
    this.state = 'open';
    this.openUntil = now + this.cooldownMs;
    this.failureCount = 0;
    this.probeInFlight = false;
  }
}
