import type { IClock, IIdGenerator, IJobStore, JobRecord } from "@june/core";

export const DEFAULT_BACKOFF_BASE_MS = 1_000;
export const DEFAULT_MAX_ATTEMPTS = 3;

export interface JobQueueOptions {
  /** How long a claim holds a job; supplied from Config. */
  readonly leaseMs: number;
  readonly backoffBaseMs?: number;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface EnqueueOptions {
  /** A deterministic id makes the enqueue exactly-once: a second insert with it fails. */
  readonly id?: string;
  readonly payload?: unknown;
  readonly maxAttempts?: number;
  /** Epoch ms; defaults to now. */
  readonly runAt?: number;
}

/** Enqueue, claim with a lease, complete, and fail with exponential backoff. */
export class JobQueue {
  private readonly leaseMs: number;
  private readonly backoffBaseMs: number;
  private readonly clock: IClock;
  private readonly ids: IIdGenerator;
  /** Ids of jobs this queue claimed and has not yet completed or failed. */
  private readonly held = new Set<string>();

  constructor(
    private readonly store: IJobStore,
    options: JobQueueOptions,
  ) {
    this.leaseMs = options.leaseMs;
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.clock = options.clock;
    this.ids = options.ids;
  }

  public enqueue(kind: string, options: EnqueueOptions = {}): Promise<JobRecord> {
    const now = this.clock.now().getTime();
    return this.store.insert({
      id: options.id ?? this.ids.next(),
      kind,
      payload: JSON.stringify(options.payload ?? {}),
      maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      runAt: options.runAt ?? now,
      now,
    });
  }

  public async claim(): Promise<JobRecord | null> {
    const now = this.clock.now().getTime();
    const job = await this.store.claimNext(now, now + this.leaseMs);
    if (job) this.held.add(job.id);
    return job;
  }

  public async complete(job: JobRecord): Promise<void> {
    await this.store.markDone(job.id, this.clock.now().getTime());
    this.held.delete(job.id);
  }

  /** Shutdown: gives back every job this queue claimed and has not finished, so another worker takes it at once. */
  public async releaseHeld(): Promise<void> {
    await this.store.releaseLeases([...this.held], this.clock.now().getTime());
    this.held.clear();
  }

  /** Retries with backoff while attempts remain; otherwise the job fails for good. */
  public async fail(job: JobRecord, error: string): Promise<void> {
    const now = this.clock.now().getTime();
    const retryAt =
      job.attempts >= job.maxAttempts ? null : now + this.backoffBaseMs * 2 ** (job.attempts - 1);
    await this.store.markFailed(job.id, now, error, retryAt);
    this.held.delete(job.id);
  }

  public get(id: string): Promise<JobRecord | null> {
    return this.store.get(id);
  }
}
