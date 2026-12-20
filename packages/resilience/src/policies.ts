import { DependencyError } from "./errors.ts";

export interface Sleeper {
  sleep(ms: number): Promise<void>;
}

export const realSleeper: Sleeper = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function withTimeout<T>(
  dependency: string,
  timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DependencyError(dependency, "timeout", `${dependency} did not answer within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 3, baseDelayMs: 200, maxDelayMs: 2_000 };

export interface AttemptReport {
  attempt: number;
  error: unknown;
  willRetry: boolean;
  delayMs: number;
}

export async function withRetry<T>(
  work: (attempt: number) => Promise<T>,
  policy: RetryPolicy = DEFAULT_RETRY,
  options: { sleeper?: Sleeper; onAttemptFailed?: (report: AttemptReport) => void; random?: () => number } = {},
): Promise<T> {
  const sleeper = options.sleeper ?? realSleeper;
  const random = options.random ?? Math.random;
  for (let attempt = 1; ; attempt++) {
    try {
      return await work(attempt);
    } catch (error) {
      const retryable = error instanceof DependencyError && error.retryable;
      const willRetry = retryable && attempt < policy.maxAttempts;
      const backoff = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
      const hinted = error instanceof DependencyError ? error.retryAfterMs : undefined;
      const delayMs = willRetry ? Math.min(policy.maxDelayMs, hinted ?? Math.round(backoff * (0.5 + random() / 2))) : 0;
      options.onAttemptFailed?.({ attempt, error, willRetry, delayMs });
      if (!willRetry) throw error;
      await sleeper.sleep(delayMs);
    }
  }
}

export interface CircuitBreakerOptions {
  failureThreshold: number;
  openForMs: number;
  now?: () => number;
}

export type CircuitState = "closed" | "open" | "half_open";

export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private state: CircuitState = "closed";
  private readonly now: () => number;

  constructor(
    private readonly dependency: string,
    private readonly options: CircuitBreakerOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  get currentState(): CircuitState {
    if (this.state === "open" && this.now() - this.openedAt >= this.options.openForMs) this.state = "half_open";
    return this.state;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.currentState === "open") {
      throw new DependencyError(this.dependency, "circuit_open", `${this.dependency} is failing; not calling it for now`);
    }
    try {
      const result = await work();
      this.failures = 0;
      this.state = "closed";
      return result;
    } catch (error) {
      const countsAsOutage = error instanceof DependencyError && error.retryable;
      if (countsAsOutage) {
        this.failures += 1;
        if (this.state === "half_open" || this.failures >= this.options.failureThreshold) {
          this.state = "open";
          this.openedAt = this.now();
        }
      }
      throw error;
    }
  }
}
