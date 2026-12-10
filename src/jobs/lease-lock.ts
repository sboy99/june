import type { IClock, ILockStore } from "@june/core";

export interface LeaseLockOptions {
  /** How long an acquire holds the lock; supplied from Config. */
  readonly leaseMs: number;
  readonly clock: IClock;
}

/** A named lock held by one owner for a lease; renew by acquiring again. */
export class LeaseLock {
  private readonly leaseMs: number;
  private readonly clock: IClock;
  /** Names this owner acquired and has not released, so shutdown can hand every one back. */
  private held: ReadonlySet<string> = new Set();

  constructor(
    private readonly store: ILockStore,
    private readonly owner: string,
    options: LeaseLockOptions,
  ) {
    this.leaseMs = options.leaseMs;
    this.clock = options.clock;
  }

  public async tryAcquire(name: string): Promise<boolean> {
    const now = this.clock.now().getTime();
    const acquired = await this.store.tryAcquire(name, this.owner, now, now + this.leaseMs);
    if (acquired) this.held = new Set([...this.held, name]);
    return acquired;
  }

  public async release(name: string): Promise<void> {
    this.held = new Set([...this.held].filter((held) => held !== name));
    await this.store.release(name, this.owner);
  }

  /** Releases every lock this owner acquired; one failing release does not stop the rest. Throws the first failure after trying all. */
  public async releaseAll(): Promise<void> {
    const results = await Promise.allSettled([...this.held].map((name) => this.release(name)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }
}
