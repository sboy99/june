// Worker composition root: the only place the worker's collaborators are built and wired.
import { safeErrorText } from "@june/core";
import type { IEventBus } from "@june/core";
import { loadConfig } from "@june/config";
import { InProcessEventBus } from "@june/events";
import { JobQueue, JobRunner, LeaseLock, type JobHandler } from "@june/jobs";
import { FileSpanExporter, Tracer, type ISpanExporter } from "@june/obs";
import { JuneDb, SqliteAuditLog, SqliteJobStore, SqliteLockStore } from "@june/store";

const RUNNER_LOCK = "job-runner";

export interface WorkerDeps {
  readonly db: JuneDb;
  readonly exporter: ISpanExporter;
  readonly jobLeaseMs: number;
  readonly lockLeaseMs: number;
  readonly clock?: () => number;
  readonly extraHandlers?: Readonly<Record<string, JobHandler>>;
  readonly onError?: (message: string, error: unknown) => void;
}

export interface Worker {
  readonly queue: JobQueue;
  readonly runner: JobRunner;
  readonly bus: IEventBus;
  readonly lock: LeaseLock;
}

const noop: JobHandler = async () => {};

export function createWorker(deps: WorkerDeps): Worker {
  const clock = deps.clock ?? Date.now;
  const tracer = new Tracer(deps.exporter);
  const bus = new InProcessEventBus();
  const audit = new SqliteAuditLog(deps.db);
  const queue = new JobQueue(new SqliteJobStore(deps.db), {
    clock,
    leaseMs: deps.jobLeaseMs,
  });
  const lock = new LeaseLock(new SqliteLockStore(deps.db), crypto.randomUUID(), {
    clock,
    leaseMs: deps.lockLeaseMs,
  });

  const traced = (kind: string, handler: JobHandler): JobHandler => async (job, envelope) => {
    const span = tracer.startSpan(`job.${kind}`, {
      traceId: envelope.traceId,
      attributes: { "job.id": job.id, "job.attempt": job.attempts },
    });
    try {
      await handler(job, envelope);
    } catch (error) {
      span.setError(safeErrorText(error));
      throw error;
    } finally {
      span.end();
    }
  };

  const raw: Record<string, JobHandler> = { noop, ...deps.extraHandlers };
  const handlers = Object.fromEntries(
    Object.entries(raw).map(([kind, handler]) => [kind, traced(kind, handler)]),
  );
  const runner = new JobRunner({
    queue,
    handlers,
    bus,
    audit,
    clock,
    ...(deps.onError ? { onError: deps.onError } : {}),
  });

  return { queue, runner, bus, lock };
}

const log = (line: string): void => void process.stderr.write(`${line}\n`);

async function main(): Promise<void> {
  const config = loadConfig();
  const db = JuneDb.open(config.dbPath);
  try {
    const { queue, runner, bus, lock } = createWorker({
      db,
      exporter: new FileSpanExporter(config.workerTraceFile),
      jobLeaseMs: config.jobLeaseMs,
      lockLeaseMs: config.lockLeaseMs,
      onError: (message, error) => log(`${message}: ${safeErrorText(error)}`),
    });
    if (!(await lock.tryAcquire(RUNNER_LOCK))) {
      log("another worker holds the job-runner lock; exiting");
      process.exitCode = 1;
      return;
    }
    try {
      bus.subscribe("job.completed", (e) => log(`job ${e.payload.jobId} completed`));
      await queue.enqueue("noop");
      const ran = await runner.drain();
      log(`worker ran ${ran} job(s)`);
    } finally {
      await lock.release(RUNNER_LOCK);
    }
  } finally {
    db.close();
  }
}

if (import.meta.main) await main();
