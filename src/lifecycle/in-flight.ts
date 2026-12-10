interface Tracked {
  readonly abort: AbortController;
  readonly done: Promise<unknown>;
}

/** Wind-down after an abort gets this long before shutdown stops waiting. */
const ABORT_WIND_DOWN_MS = 5_000;

const sleep = (ms: number): Promise<"timeout"> =>
  new Promise((resolve) => {
    setTimeout(() => resolve("timeout"), ms).unref();
  });

/**
 * The running Turns of a process. On shutdown they get a grace period to finish; whatever is
 * still running is aborted, which pauses the Turn: the Loop stops and stores what it has.
 */
export class InFlight {
  private readonly running = new Set<Tracked>();

  public get size(): number {
    return this.running.size;
  }

  /** Runs `work`, remembering it (and its abort handle) until it settles. */
  public track<T>(abort: AbortController, work: () => Promise<T>): Promise<T> {
    const done = work();
    const tracked: Tracked = { abort, done };
    this.running.add(tracked);
    const forget = (): void => void this.running.delete(tracked);
    done.then(forget, forget);
    return done;
  }

  /** Waits up to `graceMs` for running work, aborts what remains, and waits briefly for it to wind down. */
  public async drain(graceMs: number): Promise<void> {
    if (await this.settledWithin(graceMs)) return;
    for (const { abort } of this.running) abort.abort();
    await this.settledWithin(ABORT_WIND_DOWN_MS);
  }

  private async settledWithin(ms: number): Promise<boolean> {
    const pending = [...this.running].map(({ done }) => done.catch(() => {}));
    if (pending.length === 0) return true;
    const outcome = await Promise.race([
      Promise.all(pending).then(() => "settled" as const),
      sleep(ms),
    ]);
    return outcome === "settled";
  }
}
