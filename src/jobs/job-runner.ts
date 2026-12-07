import type { Envelope, IAuditLog, IEventBus, JobRecord, JuneEvent } from "@june/core";
import type { JobQueue } from "./job-queue.ts";

export type JobHandler = (job: JobRecord, envelope: Envelope) => Promise<void>;

export interface JobRunnerDeps {
  readonly queue: JobQueue;
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly bus: IEventBus;
  readonly audit: IAuditLog;
  readonly clock?: () => number;
  readonly newTraceId?: () => string;
  readonly onError?: (message: string, error: unknown) => void;
}

const SYSTEM_USER = "system";

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "unexpected error";

/** Claims due jobs and runs their handlers; reports outcomes on the bus and the audit log. */
export class JobRunner {
  private readonly clock: () => number;
  private readonly newTraceId: () => string;
  private readonly onError: (message: string, error: unknown) => void;

  constructor(private readonly deps: JobRunnerDeps) {
    this.clock = deps.clock ?? Date.now;
    this.newTraceId = deps.newTraceId ?? (() => crypto.randomUUID().replaceAll("-", ""));
    this.onError = deps.onError ?? ((message, error) => console.error(message, errorMessage(error)));
  }

  /** Runs at most one due job. Returns false when nothing was due. */
  async runOnce(): Promise<boolean> {
    const job = await this.deps.queue.claim();
    if (!job) return false;
    const envelope: Envelope = {
      userId: SYSTEM_USER,
      sessionId: `job:${job.id}`,
      traceId: this.newTraceId(),
      principal: "scheduler",
    };
    const handler = this.deps.handlers[job.kind];
    try {
      if (!handler) throw new Error(`no handler for job kind: ${job.kind}`);
      await handler(job, envelope);
    } catch (error) {
      await this.deps.queue.fail(job, errorMessage(error));
      await this.report(
        (base) => ({ ...base, type: "job.failed", payload: { jobId: job.id, attempts: job.attempts } }),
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
  async drain(): Promise<number> {
    let ran = 0;
    while (await this.runOnce()) ran += 1;
    return ran;
  }

  private async report(
    build: (base: { envelope: Envelope; occurredAt: string }) => JuneEvent,
    job: JobRecord,
    envelope: Envelope,
  ): Promise<void> {
    const occurredAt = new Date(this.clock()).toISOString();
    const event = build({ envelope, occurredAt });
    try {
      await this.deps.bus.publish(event);
      await this.deps.audit.append({
        envelope,
        action: event.type,
        payloadHash: await hashPayload(job.payload),
        occurredAt,
      });
    } catch (error) {
      this.onError(`failed to report ${event.type} for job ${job.id}`, error);
    }
  }
}

async function hashPayload(payload: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
