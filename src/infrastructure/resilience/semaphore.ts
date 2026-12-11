export class SemaphoreTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`timed out waiting ${timeoutMs}ms for a model slot`);
    this.name = 'SemaphoreTimeoutError';
  }
}

/**
 * Bounded concurrency gate. Waiting requests queue FIFO up to `timeoutMs`,
 * which protects a rate-limited upstream from a thundering herd while keeping
 * the caller's own per-attempt timeout meaningful (it starts after acquire).
 */
export class Semaphore {
  private available: number;
  private readonly waiters: Array<{
    resolve: (release: () => void) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error('limit must be an integer >= 1');
    }
    this.available = limit;
  }

  async acquire(timeoutMs: number): Promise<() => void> {
    if (this.available > 0) {
      this.available -= 1;
      return this.createRelease();
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) {
            this.waiters.splice(index, 1);
          }
          reject(new SemaphoreTimeoutError(timeoutMs));
        }, timeoutMs),
      };
      waiter.timer.unref?.();
      this.waiters.push(waiter);
    });
  }

  getAvailable(): number {
    return this.available;
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.releaseOne();
    };
  }

  private releaseOne(): void {
    const next = this.waiters.shift();
    if (!next) {
      this.available += 1;
      return;
    }
    clearTimeout(next.timer);
    next.resolve(this.createRelease());
  }
}
