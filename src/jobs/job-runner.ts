import { METRIC, safeErrorText, sha256Hex } from "@june/core";
import type {
  Envelope,
  IAuditLog,
  IClock,
  IEventBus,
  IIdGenerator,
  IMetrics,
  JobRecord,
  JuneEvent,
} from "@june/core";

import type { JobQueue } from "./job-queue.ts";

export type JobHandler = (job: JobRecord, envelope: Envelope) => Promise<void>;

export interface JobRunnerDeps {
  readonly queue: JobQueue;
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly bus: IEventBus;
  readonly audit: IAuditLog;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Receives `job.lag_ms`: how long each job waited past its `runAt` before it was claimed. */
  readonly metrics?: IMetrics;
  /** Called when reporting an outcome fails; the composition root decides where it goes. */
  readonly onError?: (message: string, error: unknown) => void;
}

const SYSTEM_USER = "system";

/**
 * The trace of the Turn that queued the job, when its payload names one: the job's spans then belong
 * to whoever owns that Turn's message, and are read and deleted with it (ADR-0017).
 */
function originTraceId(payload: string): string | undefined {
  try {
    const { traceId } = (JSON.parse(payload) ?? {}) as { readonly traceId?: unknown };
    return typeof traceId === "string" && traceId !== "" ? traceId : undefined;
  } catch {
    // A payload that is not JSON fails in its handler, which reports it.
    return undefined;
  }
}

/** Claims due jobs and runs their handlers; reports outcomes on the bus and the audit log. */
export class JobRunner {
  private readonly clock: IClock;
  private readonly onError: (message: string, error: unknown) => void;

  constructor(private readonly deps: JobRunnerDeps) {
    this.clock = deps.clock;
    this.onError = deps.onError ?? (() => {});
  }

  /** Runs at most one due job. Returns false when nothing was due. */
  public async runOnce(): Promise<boolean> {
    const job = await this.deps.queue.claim();
    if (!job) return false;
    this.deps.metrics?.histogram(
      METRIC.jobLagMs,
      Math.max(0, this.clock.now().getTime() - job.runAt),
      { kind: job.kind },
    );
    const envelope: Envelope = {
      userId: SYSTEM_USER,
      sessionId: `job:${job.id}`,
      traceId: originTraceId(job.payload) ?? this.deps.ids.nextTraceId(),
      principal: "scheduler",
    };
    const handler = this.deps.handlers[job.kind];
    try {
      if (!handler) throw new Error(`no handler for job kind: ${job.kind}`);
      await handler(job, envelope);
    } catch (error) {
      await this.deps.queue.fail(job, safeErrorText(error));
      await this.report(
        (base) => ({
          ...base,
          type: "job.failed",
          payload: { jobId: job.id, attempts: job.attempts },
        }),
        job,
        envelope,
      );
      return true;
    }
    await this.deps.queue.complete(job);
    await this.report(
      (base) => ({ ...base, type: "job.completed", payload: { jobId: job.id } }),
      job,
      envelope,
    );
    return true;
  }

  /** Runs due jobs until none remain. Returns how many ran. */
  public async drain(): Promise<number> {
    let ran = 0;
    while (await this.runOnce()) ran += 1;
    return ran;
  }

  private async report(
    build: (base: { envelope: Envelope; occurredAt: string }) => JuneEvent,
    job: JobRecord,
    envelope: Envelope,
  ): Promise<void> {
    const occurredAt = this.clock.now().toISOString();
    const event = build({ envelope, occurredAt });
    try {
      await this.deps.bus.publish(event);
      await this.deps.audit.append({
        envelope,
        action: event.type,
        payloadHash: await sha256Hex(job.payload),
        occurredAt,
      });
    } catch (error) {
      this.onError(`failed to report ${event.type} for job ${job.id}`, error);
    }
  }
}
