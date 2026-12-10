import { createInboundDeduper } from "@app/api/shared/idempotency.ts";
import { createModels, type Models as ModelServices } from "@app/api/shared/models.ts";
import { createDockerSandboxes } from "@app/api/shared/sandboxes.ts";
import { validateStartupWithDefaults } from "@app/api/shared/startup.ts";
import { resolveWindows } from "@app/api/shared/windows.ts";
import {
  type Config,
  loadAffectConfig,
  loadConfig,
  loadFeedbackConfig,
  loadInboundConfig,
  loadMemoryWriteConfig,
  loadPolicies,
  loadRecallConfig,
  loadReflectionConfig,
  loadSessionSummaryConfig,
  loadSkillLifecycleConfig,
  loadSkillMinerConfig,
  loadToolsetConfig,
} from "@june/config";
import { SoulProvider } from "@june/context";
// Worker composition root: the only place the worker's collaborators are built and wired.
import {
  FEEDBACK_CLASSIFY_JOB,
  REFLECTION_JOB,
  REINDEX_JOB,
  RUN_JOB,
  safeErrorText,
  SESSION_SUMMARIZE_JOB,
  TURN_EXTRACT_JOB,
} from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  IClock,
  IEventBus,
  IIdGenerator,
  IMetrics,
  IPromptRegistry,
  ISandboxFactory,
  ITraceSpan,
  JobRecord,
} from "@june/core";
import { InProcessEventBus } from "@june/events";
import { type JobHandler, JobQueue, JobRunner, LeaseLock } from "@june/jobs";
import { Lifecycle } from "@june/lifecycle";
import {
  FileSpanExporter,
  InMemoryMetrics,
  type ISpanExporter,
  MetricsFlusher,
  Tracer,
} from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { PromptRegistry } from "@june/prompts";
import { type Scheduler, TICK_INTERVAL_MS, TICK_LOCK } from "@june/scheduler";
import { enqueueSkillMine } from "@june/skills";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteJobStore,
  SqliteLockStore,
  SqliteWorkerHeartbeat,
} from "@june/store";

import { every } from "./every.ts";
import { createExtractor, type ExtractionDeps } from "./extraction.ts";
import { createFeedback, type FeedbackDeps, type InferredFeedback } from "./feedback.ts";
import { createLifecycle, createSkillLifecycle, LIFECYCLE_INTERVAL_MS } from "./lifecycle.ts";
import { createReflection, type Reflection, type ReflectionDeps } from "./reflection.ts";
import { createReindex, type Reindex } from "./reindex.ts";
import { RunLoopFactory, type Runs, type RunsDeps, RunsFactory } from "./runs.ts";
import { createSessionSummarizer, type SessionSummaryDeps } from "./session-summary.ts";
import { registerWorkerShutdown } from "./shutdown.ts";
import { createSkillHandlers } from "./skill-jobs/index.ts";
import type { SkillMiningDeps, Skills, SkillStagingWiring } from "./skills.ts";
import { createSkills } from "./skills.ts";

const RUNNER_LOCK = "job-runner";

export interface WorkerDeps {
  readonly db: JuneDb;
  readonly exporter: ISpanExporter;
  readonly jobLeaseMs: number;
  readonly lockLeaseMs: number;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Turns on `memory.extract`. Without it the worker leaves Extraction jobs pending. */
  readonly extraction?: ExtractionDeps;
  /** Turns on Schedules: `schedule.run` jobs and the Scheduler. Without it the worker never fires a Schedule. */
  readonly runs?: RunsDeps;
  /** Turns on Reflection: `reflection.run` jobs and the trigger. Without it the worker never reflects. */
  readonly reflection?: ReflectionDeps;
  /** Turns on inferred Feedback: `feedback.classify` jobs and the Abandon sweep. Without it the worker infers none. */
  readonly feedback?: FeedbackDeps;
  /** Turns on Session summaries: `session.summarize` jobs. Without it the worker leaves them pending. */
  readonly sessionSummary?: SessionSummaryDeps;
  /** The Skill index and git store. Present only in the worker: the api never holds a writable Skill store. */
  readonly skills?: Skills;
  /** Turns on the Skill miner: a `skills.mine` job after each Reflection. Needs `skills` and `reflection`. */
  readonly skillMining?: SkillMiningDeps;
  /** Turns on Skill staging: the miner queues a `skills.stage` job per Version it writes, and the worker runs it. Needs `skillMining`. */
  readonly skillStaging?: SkillStagingWiring;
  /** Receives job lag. */
  readonly metrics?: IMetrics;
  readonly extraHandlers?: Readonly<Record<string, SpannedJobHandler>>;
  readonly onError?: (message: string, error: unknown) => void;
}

export interface Worker {
  readonly queue: JobQueue;
  readonly runner: JobRunner;
  readonly bus: IEventBus;
  readonly lock: LeaseLock;
  /** Present with `skills`: the only writer of the skills repo. */
  readonly skills?: Skills;
  /** Present with `extraction` (it carries the embedder): the start-up re-index check. */
  readonly reindex?: Reindex;
  /** Present with `runs`: call `tick()` every `TICK_INTERVAL_MS`. */
  readonly scheduler?: Scheduler;
  /** Present with `reflection`: call `trigger.sweep()` every `TICK_INTERVAL_MS`. */
  readonly reflection?: Reflection;
  /** Present with `feedback`: call `abandon.sweep()` every `TICK_INTERVAL_MS`. */
  readonly feedback?: InferredFeedback;
}

/** A job handler that also gets the `job.<kind>` span, to nest its own spans under. */
export type SpannedJobHandler = (
  job: JobRecord,
  envelope: Envelope,
  span: ITraceSpan,
) => Promise<void>;

const noop: JobHandler = async () => {};

interface WorkerParts {
  readonly tracer: Tracer;
  readonly bus: IEventBus;
  readonly audit: SqliteAuditLog;
  readonly queue: JobQueue;
  readonly lock: LeaseLock;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** Wraps a handler in its `job.<kind>` span, which ends (and carries any error) with the job. */
const traced =
  (tracer: Tracer, kind: string, handler: SpannedJobHandler): JobHandler =>
  async (job, envelope) => {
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

/** The handlers of every job kind this worker runs; Extraction and re-index only with `deps.extraction`. */
function buildHandlers(
  deps: WorkerDeps,
  parts: WorkerParts,
): {
  handlers: Record<string, JobHandler>;
  reindex?: Reindex;
  runs?: Runs;
  reflection?: Reflection;
  feedback?: InferredFeedback;
} {
  const { tracer, bus, audit, queue, lock, clock, ids } = parts;
  const raw: Record<string, SpannedJobHandler> = { noop, ...deps.extraHandlers };
  const reindex = deps.extraction
    ? createReindex(deps.extraction, { db: deps.db, audit, queue, lock, clock })
    : undefined;
  if (deps.extraction) {
    const extractor = createExtractor(deps.extraction, {
      db: deps.db,
      audit,
      events: bus,
      tracer,
      clock,
      ids,
    });
    raw[TURN_EXTRACT_JOB] = (job, envelope, span) => extractor.handle(job, envelope, span);
  }
  if (reindex) {
    raw[REINDEX_JOB] = async (job, envelope) => {
      await reindex.reindexer.handle(job.payload, envelope);
    };
  }
  const runs = deps.runs
    ? new RunsFactory(deps.runs, {
        db: deps.db,
        audit,
        events: bus,
        tracer,
        clock,
        ids,
        tickLock: { tryAcquire: () => lock.tryAcquire(TICK_LOCK) },
      }).create()
    : undefined;
  if (runs) raw[RUN_JOB] = (job, envelope, span) => runs.handler.handle(job, envelope, span);
  const reflection = deps.reflection
    ? createReflection(deps.reflection, {
        db: deps.db,
        audit,
        events: bus,
        tracer,
        queue,
        lock,
        clock,
        ids,
      })
    : undefined;
  const mining = deps.skillMining && deps.skills && reflection;
  if (reflection) {
    raw[REFLECTION_JOB] = async (job, envelope, span) => {
      await reflection.reflector.handle(job, envelope, span);
      if (mining) await enqueueSkillMine(queue, job);
    };
  }
  if (deps.skills) {
    const skillHandlers = createSkillHandlers(
      {
        skills: deps.skills,
        ...(deps.skillMining ? { mining: deps.skillMining } : {}),
        ...(deps.skillStaging ? { staging: deps.skillStaging } : {}),
      },
      { db: deps.db, audit, events: bus, queue, clock, ids },
    );
    Object.assign(raw, skillHandlers);
  }
  const feedback = deps.feedback
    ? createFeedback(deps.feedback, { db: deps.db, clock, ids })
    : undefined;
  if (feedback)
    raw[FEEDBACK_CLASSIFY_JOB] = (job, envelope, span) =>
      feedback.classifier.handle(job, envelope, span);
  if (deps.sessionSummary) {
    const summarizer = createSessionSummarizer(deps.sessionSummary, {
      db: deps.db,
      audit,
      events: bus,
      clock,
    });
    raw[SESSION_SUMMARIZE_JOB] = (job, envelope, span) => summarizer.handle(job, envelope, span);
  }
  const handlers = Object.fromEntries(
    Object.entries(raw).map(([kind, handler]) => [kind, traced(tracer, kind, handler)]),
  );
  return {
    handlers,
    ...(reindex ? { reindex } : {}),
    ...(runs ? { runs } : {}),
    ...(reflection ? { reflection } : {}),
    ...(feedback ? { feedback } : {}),
  };
}

export function createWorker(deps: WorkerDeps): Worker {
  const { clock, ids } = deps;
  const tracer = new Tracer(deps.exporter, clock);
  const bus = new InProcessEventBus();
  const audit = new SqliteAuditLog(deps.db);
  const queue = new JobQueue(new SqliteJobStore(deps.db), { clock, ids, leaseMs: deps.jobLeaseMs });
  const lock = new LeaseLock(new SqliteLockStore(deps.db), ids.next(), {
    clock,
    leaseMs: deps.lockLeaseMs,
  });
  const { handlers, reindex, runs, reflection, feedback } = buildHandlers(deps, {
    tracer,
    bus,
    audit,
    queue,
    lock,
    clock,
    ids,
  });
  const runner = new JobRunner({
    queue,
    handlers,
    bus,
    audit,
    clock,
    ids,
    ...(deps.metrics ? { metrics: deps.metrics } : {}),
    ...(deps.onError ? { onError: deps.onError } : {}),
  });
  return {
    queue,
    runner,
    bus,
    lock,
    ...(deps.skills ? { skills: deps.skills } : {}),
    ...(reindex ? { reindex } : {}),
    ...(runs ? { scheduler: runs.scheduler } : {}),
    ...(reflection ? { reflection } : {}),
    ...(feedback ? { feedback } : {}),
  };
}

const log = (line: string): void => void process.stderr.write(`${line}\n`);

const POLL_MS = 2_000;
const METRICS_FLUSH_MS = 15_000;

/** The shared model services plus what the worker's handlers read from them. */
interface Models extends ModelServices {
  readonly prompts: IPromptRegistry;
  readonly metrics: IMetrics;
}

/** Builds what inferred Feedback needs from the environment: the small-Tier gateway and the thresholds. */
function feedbackFromEnv({ gateway, prompts }: Models): FeedbackDeps {
  return { gateway, prompts, config: loadFeedbackConfig(), affect: loadAffectConfig() };
}

/** Builds what Session summaries need from the environment: the small-Tier gateway and the cap. */
function sessionSummaryFromEnv({ gateway, prompts }: Models): SessionSummaryDeps {
  return { gateway, prompts, summaryTokens: loadSessionSummaryConfig().tokens };
}

/** Builds what Reflection needs from the environment: the small-Tier gateway and the embedder. */
function reflectionFromEnv({ gateway, prompts, embedder, embedVersion }: Models): ReflectionDeps {
  return {
    gateway,
    prompts,
    embedder,
    wantedVersion: embedVersion,
    writeConfig: loadMemoryWriteConfig(),
    config: loadReflectionConfig(),
    rapportDelta: loadAffectConfig().rapportDelta,
  };
}

/** Builds what Extraction needs from the environment: the small-Tier gateway and the embedder. */
function extractionFromEnv({ gateway, prompts, embedder, embedVersion }: Models): ExtractionDeps {
  return {
    gateway,
    prompts,
    embedder,
    wantedVersion: embedVersion,
    writeConfig: loadMemoryWriteConfig(),
    recall: loadRecallConfig(),
  };
}

/**
 * Builds what Runs need from the environment (ADR-0006). The worker composes its own Loop from the
 * same config the API reads: the checked-in Policies, Docker Sandboxes and the shared gateway.
 * MCP tools are not loaded: the scheduler Policy denies every tool it does not list.
 */
async function runsFromEnv(
  config: Config,
  { gateway, embedder, metrics }: Models,
  sandboxes: ISandboxFactory,
): Promise<RunsDeps> {
  return {
    gateway,
    metrics,
    embedder,
    soul: await SoulProvider.load(config.soulFile, (path) => Bun.file(path).text()),
    recall: loadRecallConfig(),
    toolsets: loadToolsetConfig(),
    window: resolveWindows({ config, env: process.env, warn: (message) => log(message) }).main,
    inputMaxChars: config.inputMaxChars,
    sandboxes,
    policies: loadPolicies(config),
    outputMaxChars: config.toolOutputMaxBytes,
    prices: config.modelInfo,
    warn: (message) => log(message),
  };
}

const startupEnvelope = (ids: IIdGenerator): Envelope => ({
  userId: "system",
  sessionId: "worker:start",
  traceId: ids.nextTraceId(),
  principal: "scheduler",
});

type Sweep = () => Promise<void>;

/** Logs `label` with the count when a sweep did something. */
const logCount = (label: string, count: number): void => {
  if (count > 0) log(`${label} ${count}`);
};

/** The periodic sweeps this worker runs, each at most once per its interval; features that are off have none. */
function buildSweeps(
  worker: Pick<Worker, "scheduler" | "reflection" | "feedback" | "skills">,
  db: JuneDb,
  lock: LeaseLock,
  clock: IClock,
  ids: IIdGenerator,
): readonly Sweep[] {
  const { scheduler, reflection, feedback, skills } = worker;
  const lifecycle = createLifecycle({ db, lock, clock, ids });
  const sweeps: Sweep[] = [
    every(
      LIFECYCLE_INTERVAL_MS,
      async () =>
        log(`lifecycle swept ${(await lifecycle.sweepAll({ dryRun: false })).length} user(s)`),
      { clock, firstAfterMs: LIFECYCLE_INTERVAL_MS },
    ),
  ];
  // Idempotency keys past their TTL are already ignored when claimed; this daily sweep only deletes them.
  const dedupe = createInboundDeduper(db, clock, loadInboundConfig().idempotencyTtlMs);
  sweeps.push(
    every(
      LIFECYCLE_INTERVAL_MS,
      async () => logCount("idempotency keys pruned:", await dedupe.prune()),
      { clock, firstAfterMs: LIFECYCLE_INTERVAL_MS },
    ),
  );
  if (skills) {
    const skillLifecycle = createSkillLifecycle({
      db,
      lock,
      clock,
      ids,
      skills,
      config: loadSkillLifecycleConfig(),
    });
    sweeps.push(
      every(
        LIFECYCLE_INTERVAL_MS,
        async () => {
          const reports = await skillLifecycle.sweepAll({ dryRun: false });
          logCount(
            "skill lifecycle deprecated:",
            reports.reduce((sum, r) => sum + r.deprecated.length, 0),
          );
        },
        { clock, firstAfterMs: LIFECYCLE_INTERVAL_MS },
      ),
    );
  }
  if (scheduler)
    sweeps.push(
      every(
        TICK_INTERVAL_MS,
        async () => logCount("scheduler queued runs:", await scheduler.tick()),
        { clock },
      ),
    );
  if (reflection) {
    sweeps.push(
      every(
        TICK_INTERVAL_MS,
        async () => logCount("reflection queued runs:", await reflection.trigger.sweep()),
        { clock },
      ),
    );
  }
  if (feedback) {
    sweeps.push(
      every(
        TICK_INTERVAL_MS,
        async () => logCount("feedback recorded abandons:", await feedback.abandon.sweep()),
        { clock },
      ),
    );
  }
  return sweeps;
}

/** Polls until `isStopping`: beats, runs the due sweeps, drains the job queue and renews the runner lock. */
async function pollLoop(
  worker: Worker,
  sweeps: readonly Sweep[],
  isStopping: () => boolean,
  beat: () => Promise<void>,
): Promise<void> {
  const { runner, lock } = worker;
  while (!isStopping()) {
    await beat();
    for (const sweep of sweeps) await sweep();
    logCount("worker ran jobs:", await runner.drain());
    await lock.tryAcquire(RUNNER_LOCK);
    await Bun.sleep(POLL_MS);
  }
}

/**
 * What staging needs: the worker's own Unattended Loop (same `RunLoopFactory` as Runs), its Sandboxes and judge model,
 * the `scheduler` Policy for replay and the `user` Policy's Grant as the creator Grant of the mined Turns.
 */
function skillStagingFromEnv(
  db: JuneDb,
  exporter: FileSpanExporter,
  { gateway, prompts }: Models,
  runs: RunsDeps,
  clock: IClock,
  ids: IIdGenerator,
): SkillStagingWiring {
  const unattendedPolicy = runs.policies.scheduler;
  const userPolicy = runs.policies.user;
  if (!unattendedPolicy || !userPolicy)
    throw new Error("Invalid policy: staging needs the scheduler and user policies");
  const loop = new RunLoopFactory(runs, {
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    tracer: new Tracer(exporter, clock),
    clock,
    ids,
  }).create();
  return {
    loop,
    sandboxes: runs.sandboxes,
    gateway,
    prompts,
    unattendedPolicy,
    creatorGrant: userPolicy.grant,
  };
}

function createWorkerFromEnv(
  config: Config,
  db: JuneDb,
  exporter: FileSpanExporter,
  models: Models,
  runs: RunsDeps,
  clock: IClock,
  ids: IIdGenerator,
): Worker {
  return createWorker({
    db,
    exporter,
    clock,
    ids,
    metrics: models.metrics,
    jobLeaseMs: config.jobLeaseMs,
    lockLeaseMs: config.lockLeaseMs,
    extraction: extractionFromEnv(models),
    runs,
    skills: createSkills(db, config.skillsDir),
    skillMining: {
      gateway: models.gateway,
      prompts: models.prompts,
      config: loadSkillMinerConfig(),
    },
    skillStaging: skillStagingFromEnv(db, exporter, models, runs, clock, ids),
    reflection: reflectionFromEnv(models),
    feedback: feedbackFromEnv(models),
    sessionSummary: sessionSummaryFromEnv(models),
    onError: (message, error) => log(`${message}: ${safeErrorText(error)}`),
  });
}

const SHUTDOWN_HOOK_TIMEOUT_MS = 40_000;

async function main(): Promise<void> {
  const env = process.env;
  const secrets = await validateStartupWithDefaults(env);
  const config = loadConfig(env);
  const clock = new SystemClock();
  const ids = new UlidGenerator(clock);
  const db = JuneDb.open(config.dbPath);
  // Both signals run these hooks in order; the worker's old `stopping` flag is the first one.
  const lifecycle = new Lifecycle({
    exit: (code) => process.exit(code),
    hookTimeoutMs: SHUTDOWN_HOOK_TIMEOUT_MS,
    onHookError: (name, error) => log(`shutdown hook ${name} failed: ${safeErrorText(error)}`),
  });
  try {
    const exporter = new FileSpanExporter(config.workerTraceFile);
    const metrics = new InMemoryMetrics();
    new MetricsFlusher(metrics, config.workerMetricsFile, clock).start(METRICS_FLUSH_MS);
    const services = createModels({
      config,
      env,
      secrets,
      tracer: new Tracer(exporter, clock),
      clock,
      audit: new SqliteAuditLog(db),
      metrics,
    });
    const models: Models = { ...services, prompts: new PromptRegistry(config.promptsDir), metrics };
    const sandboxes = createDockerSandboxes(config, log);
    const worker = createWorkerFromEnv(
      config,
      db,
      exporter,
      models,
      await runsFromEnv(config, models, sandboxes),
      clock,
      ids,
    );
    const { queue, bus, lock, reindex } = worker;
    const heartbeat = new SqliteWorkerHeartbeat(db);
    const workerId = ids.next();
    let polling: Promise<void> = Promise.resolve();
    // The running job finishes, the loop stops, then leases and the runner lock are handed back.
    registerWorkerShutdown(lifecycle, {
      polling: () => polling,
      queue,
      releaseLocks: () => lock.releaseAll(),
      sandboxes,
      db,
    });
    lifecycle.listen(process);
    if (!(await lock.tryAcquire(RUNNER_LOCK))) {
      log("another worker holds the job-runner lock; exiting");
      process.exitCode = 1;
      await lifecycle.shutdown("lock held");
      return;
    }
    bus.subscribe("job.completed", (e) => log(`job ${e.payload.jobId} completed`));
    await queue.enqueue("noop");
    await reindex?.schedule(startupEnvelope(ids));
    // Extraction catches up on whatever the API queued while the worker was down, then keeps polling.
    polling = pollLoop(
      worker,
      buildSweeps(worker, db, lock, clock, ids),
      () => lifecycle.stopping,
      () => heartbeat.beat(workerId, clock.now().getTime()),
    );
    await polling;
    // Reached only after a signal: the hooks finish and the process exits.
    await lifecycle.shutdown("poll loop ended");
  } catch (error) {
    await lifecycle.shutdown("startup failed");
    throw error;
  }
}

if (import.meta.main) await main();
