import { isRetryableStatus, ModelProviderError } from "./model-provider-error.ts";

export interface RetryOptions {
  /** Same-model retries after the first attempt; 0 turns retrying off. */
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

/** Same-model retries on 429 and 5xx, with exponential backoff and full jitter. */
export class RetryPolicy {
  constructor(
    private readonly options: RetryOptions,
    private readonly random: () => number = Math.random,
  ) {}

  /** `attempt` counts from 0 for the first call. */
  public shouldRetry(attempt: number, error: unknown): boolean {
    return (
      attempt < this.options.maxRetries &&
      error instanceof ModelProviderError &&
      isRetryableStatus(error.status)
    );
  }

  public delayMs(attempt: number): number {
    const ceiling = Math.min(this.options.maxDelayMs, this.options.baseDelayMs * 2 ** attempt);
    return Math.floor(this.random() * ceiling);
  }
}
