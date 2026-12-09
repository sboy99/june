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

  constructor(
    private readonly store: IJobStore,
    options: JobQueueOptions,
  ) {
    this.leaseMs = options.leaseMs;
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.clock = options.clock;
    this.ids = options.ids;
  }

  enqueue(kind: string, options: EnqueueOptions = {}): Promise<JobRecord> {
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

  claim(): Promise<JobRecord | null> {
    const now = this.clock.now().getTime();
    return this.store.claimNext(now, now + this.leaseMs);
  }

  complete(job: JobRecord): Promise<void> {
    return this.store.markDone(job.id, this.clock.now().getTime());
  }

  /** Retries with backoff while attempts remain; otherwise the job fails for good. */
  fail(job: JobRecord, error: string): Promise<void> {
    const now = this.clock.now().getTime();
    const retryAt =
      job.attempts >= job.maxAttempts ? null : now + this.backoffBaseMs * 2 ** (job.attempts - 1);
    return this.store.markFailed(job.id, now, error, retryAt);
  }

  get(id: string): Promise<JobRecord | null> {
    return this.store.get(id);
  }
}
