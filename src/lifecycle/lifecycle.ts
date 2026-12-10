export type ShutdownHook = () => void | Promise<void>;

/** The part of `process` Lifecycle needs. */
export interface SignalSource {
  once(signal: string, handler: () => void): unknown;
}

export interface LifecycleOptions {
  /** Called with the process exit code once every hook has run. Only `listen` uses it. */
  readonly exit?: (code: number) => void;
  /** Called when a hook throws or times out; shutdown carries on with the next hook. */
  readonly onHookError?: (name: string, error: unknown) => void;
  /** Longest one hook may run before shutdown moves on. */
  readonly hookTimeoutMs?: number;
}

const SIGNALS = ["SIGINT", "SIGTERM"] as const;
const DEFAULT_HOOK_TIMEOUT_MS = 30_000;

interface Hook {
  readonly name: string;
  readonly run: ShutdownHook;
}

/**
 * The one place a process shuts down. Hooks register in the composition root and run in order:
 * stop accepting, finish or pause running loops, release job leases, checkpoint the WAL, close the db.
 * A hook that fails or hangs is reported and the rest still run.
 */
export class Lifecycle {
  private readonly hooks: Hook[] = [];
  private shutdownPromise: Promise<void> | undefined;

  constructor(private readonly options: LifecycleOptions = {}) {}

  /** True once shutdown has begun: loops should not start new work. */
  public get stopping(): boolean {
    return this.shutdownPromise !== undefined;
  }

  public register(name: string, run: ShutdownHook): void {
    this.hooks.push({ name, run });
  }

  /** Starts shutdown on SIGINT or SIGTERM, then exits with 0. Signals are handled nowhere else. */
  public listen(source: SignalSource): void {
    for (const signal of SIGNALS) {
      source.once(signal, () => {
        void this.shutdown(signal).then(() => this.options.exit?.(0));
      });
    }
  }

  /** Runs every hook once, in order. Later calls share the first run. */
  public shutdown(reason: string): Promise<void> {
    this.shutdownPromise ??= this.runHooks(reason);
    return this.shutdownPromise;
  }

  private async runHooks(_reason: string): Promise<void> {
    for (const hook of [...this.hooks]) {
      try {
        await this.withTimeout(hook);
      } catch (error) {
        this.options.onHookError?.(hook.name, error);
      }
    }
  }

  private async withTimeout({ name, run }: Hook): Promise<void> {
    const limitMs = this.options.hookTimeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`shutdown hook ${name} timed out after ${limitMs} ms`)),
        limitMs,
      );
    });
    try {
      await Promise.race([Promise.resolve().then(run), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
