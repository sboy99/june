import type {
  Envelope,
  IClock,
  IEventBus,
  IIdGenerator,
  IMetrics,
  ITraceSpan,
  JobRecord,
} from "@june/core";
import type { JobQueue, JobRunner, LeaseLock } from "@june/jobs";
import type { ISpanExporter, Tracer } from "@june/obs";
import type { Scheduler } from "@june/scheduler";
import type { JuneDb, SqliteAuditLog } from "@june/store";

import type { ExtractionDeps } from "./extraction.ts";
import type { FeedbackDeps, InferredFeedback } from "./feedback.ts";
import type { Reflection, ReflectionDeps } from "./reflection.ts";
import type { Reindex } from "./reindex.ts";
import type { RunsDeps } from "./runs.ts";
import type { SessionSummaryDeps } from "./session-summary.ts";
import type { SkillMiningDeps, Skills, SkillStagingWiring } from "./skills.ts";

/** A job handler that also gets the `job.<kind>` span, to nest its own spans under. */
export type SpannedJobHandler = (
  job: JobRecord,
  envelope: Envelope,
  span: ITraceSpan,
) => Promise<void>;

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

/** The collaborators `createWorker` builds once and hands to `buildHandlers`. */
export interface WorkerParts {
  readonly tracer: Tracer;
  readonly bus: IEventBus;
  readonly audit: SqliteAuditLog;
  readonly queue: JobQueue;
  readonly lock: LeaseLock;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}
