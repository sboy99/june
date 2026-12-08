// Worker composition root: the only place the worker's collaborators are built and wired.
import { REINDEX_JOB, safeErrorText, TURN_EXTRACT_JOB } from "@june/core";
import type { Envelope, IEventBus, ITraceSpan, JobRecord } from "@june/core";
import {
  DEFAULT_SECRET_SCOPES,
  loadConfig,
  loadEmbedConfig,
  loadLlmConfig,
  loadMemoryWriteConfig,
  loadRecallConfig,
  MODEL_SCOPE,
  readEmbedApiKey,
  SecretStore,
} from "@june/config";
import { ModelGateway, OpenAiCompatEmbedder, OpenAiCompatProvider } from "@june/gateway";
import { InProcessEventBus } from "@june/events";
import { JobQueue, JobRunner, LeaseLock, type JobHandler } from "@june/jobs";
import { FileSpanExporter, Tracer, type ISpanExporter } from "@june/obs";
import { JuneDb, SqliteAuditLog, SqliteJobStore, SqliteLockStore } from "@june/store";
import { createExtractor, type ExtractionDeps } from "./extraction.ts";
import { createReindex, type Reindex } from "./reindex.ts";

const RUNNER_LOCK = "job-runner";

export interface WorkerDeps {
  readonly db: JuneDb;
  readonly exporter: ISpanExporter;
  readonly jobLeaseMs: number;
  readonly lockLeaseMs: number;
  readonly clock?: () => number;
  /** Turns on `memory.extract`. Without it the worker leaves Extraction jobs pending. */
  readonly extraction?: ExtractionDeps;
  readonly extraHandlers?: Readonly<Record<string, SpannedJobHandler>>;
  readonly onError?: (message: string, error: unknown) => void;
}

export interface Worker {
  readonly queue: JobQueue;
  readonly runner: JobRunner;
  readonly bus: IEventBus;
  readonly lock: LeaseLock;
  /** Present with `extraction` (it carries the embedder): the start-up re-index check. */
  readonly reindex?: Reindex;
}

/** A job handler that also gets the `job.<kind>` span, to nest its own spans under. */
export type SpannedJobHandler = (job: JobRecord, envelope: Envelope, span: ITraceSpan) => Promise<void>;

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

  const traced = (kind: string, handler: SpannedJobHandler): JobHandler => async (job, envelope) => {
    const span = tracer.startSpan(`job.${kind}`, {
      traceId: envelope.traceId,
      attributes: { "job.id": job.id, "job.attempt": job.attempts },
    });
    try {
      await handler(job, envelope, span);
    } catch (error) {
      span.setError(safeErrorText(error));
      throw error;
    } finally {
      span.end();
    }
  };

  const raw: Record<string, SpannedJobHandler> = { noop, ...deps.extraHandlers };
  if (deps.extraction) {
    const extractor = createExtractor(deps.extraction, { db: deps.db, audit, events: bus, tracer, clock });
    raw[TURN_EXTRACT_JOB] = (job, envelope, span) => extractor.handle(job, envelope, span);
  }
  const reindex = deps.extraction
    ? createReindex(deps.extraction, { db: deps.db, audit, queue, lock, clock })
    : undefined;
  if (reindex) {
    raw[REINDEX_JOB] = async (job, envelope) => {
      await reindex.reindexer.handle(job.payload, envelope);
    };
  }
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

  return { queue, runner, bus, lock, ...(reindex ? { reindex } : {}) };
}

const log = (line: string): void => void process.stderr.write(`${line}\n`);

const POLL_MS = 2_000;

/** Builds what Extraction needs from the environment: the small-Tier gateway and the embedder. */
function extractionFromEnv(db: JuneDb, tracer: Tracer): ExtractionDeps {
  const llm = loadLlmConfig();
  const embed = loadEmbedConfig();
  const secrets = new SecretStore(process.env, { ...DEFAULT_SECRET_SCOPES });
  const gateway = new ModelGateway(
    new OpenAiCompatProvider({ baseUrl: llm.baseUrl, apiKey: secrets.get("JUNE_LLM_API_KEY", MODEL_SCOPE) }),
    { main: llm.mainModel, small: llm.smallModel },
    tracer,
    { fallbackModel: llm.fallbackModel, timeoutMs: llm.timeoutMs, audit: new SqliteAuditLog(db) },
  );
  const embedder = new OpenAiCompatEmbedder({
    baseUrl: embed.baseUrl,
    apiKey: readEmbedApiKey(secrets),
    timeoutMs: embed.timeoutMs,
    tracer,
  });
  return {
    gateway,
    embedder,
    wantedVersion: embed.version,
    writeConfig: loadMemoryWriteConfig(),
    recall: loadRecallConfig(),
  };
}

const startupEnvelope = (): Envelope => ({
  userId: "system",
  sessionId: "worker:start",
  traceId: crypto.randomUUID().replaceAll("-", ""),
  principal: "scheduler",
});

async function main(): Promise<void> {
  const config = loadConfig();
  const db = JuneDb.open(config.dbPath);
  try {
    const exporter = new FileSpanExporter(config.workerTraceFile);
    const { queue, runner, bus, lock, reindex } = createWorker({
      db,
      exporter,
      jobLeaseMs: config.jobLeaseMs,
      lockLeaseMs: config.lockLeaseMs,
      extraction: extractionFromEnv(db, new Tracer(exporter)),
      onError: (message, error) => log(`${message}: ${safeErrorText(error)}`),
    });
    if (!(await lock.tryAcquire(RUNNER_LOCK))) {
      log("another worker holds the job-runner lock; exiting");
      process.exitCode = 1;
      return;
    }
    let stopping = false;
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void (stopping = true));
    try {
      bus.subscribe("job.completed", (e) => log(`job ${e.payload.jobId} completed`));
      await queue.enqueue("noop");
      await reindex?.schedule(startupEnvelope());
      // Extraction catches up on whatever the API queued while the worker was down, then keeps polling.
      while (!stopping) {
        const ran = await runner.drain();
        if (ran > 0) log(`worker ran ${ran} job(s)`);
        await lock.tryAcquire(RUNNER_LOCK);
        await Bun.sleep(POLL_MS);
      }
    } finally {
      await lock.release(RUNNER_LOCK);
    }
  } finally {
    db.close();
  }
}

if (import.meta.main) await main();
