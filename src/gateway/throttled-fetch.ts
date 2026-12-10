const WINDOW_MS = 60_000;

export interface ThrottledFetchOptions {
  /** Most requests allowed in any rolling minute. */
  readonly perMinute: number;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** Waits `ms`; must reject if `signal` aborts first. */
  readonly sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
}

/**
 * A `fetch` that sends at most `perMinute` requests in any rolling minute and delays the rest.
 * Share one instance between clients of the same provider key (chat and embeddings), so a provider
 * with a hard requests-per-minute cap is never hit with a 429 from June's own traffic.
 */
export class ThrottledFetch {
  private sentAt: readonly number[] = [];
  private readonly inner: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal | null) => Promise<void>;

  constructor(private readonly options: ThrottledFetchOptions) {
    this.inner = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? abortableSleep;
  }

  /** Bound to this instance, so it can be passed on as a plain `fetch`. */
  public readonly fetch: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      await this.waitForSlot(init?.signal);
      return this.inner(input, init);
    },
    { preconnect: (url: string | URL) => globalThis.fetch.preconnect(url) },
  );

  private async waitForSlot(signal: AbortSignal | null | undefined): Promise<void> {
    for (;;) {
      signal?.throwIfAborted();
      const now = this.now();
      const recent = this.sentAt.filter((at) => now - at < WINDOW_MS);
      if (recent.length < this.options.perMinute) {
        this.sentAt = [...recent, now];
        return;
      }
      this.sentAt = recent;
      await this.sleep(recent[0]! + WINDOW_MS - now, signal);
    }
  }
}

function abortableSleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
