/** A lock by name; `LeaseLock` fits. */
export interface ILeaseLock {
  tryAcquire(name: string): Promise<boolean>;
  release(name: string): Promise<void>;
}
