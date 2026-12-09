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

  constructor(
    private readonly store: ILockStore,
    private readonly owner: string,
    options: LeaseLockOptions,
  ) {
    this.leaseMs = options.leaseMs;
    this.clock = options.clock;
  }

  tryAcquire(name: string): Promise<boolean> {
    const now = this.clock.now().getTime();
    return this.store.tryAcquire(name, this.owner, now, now + this.leaseMs);
  }

  release(name: string): Promise<void> {
    return this.store.release(name, this.owner);
  }
}
