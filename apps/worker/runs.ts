import { createContext } from "@app/api/shared/context.ts";
import { createGates } from "@app/api/shared/gates.ts";
import { createLoop } from "@app/api/shared/loop.ts";
import type { RecallConfig } from "@june/config";
import type { SoulProvider } from "@june/context";
import type {
  IAuditLog,
  IClock,
  IEmbedder,
  IEventBus,
  IIdGenerator,
  ILoopRunner,
  IMetrics,
  IModelGateway,
  ISandboxFactory,
  ITool,
  ITracer,
  ModelPriceTable,
  Policy,
  Principal,
} from "@june/core";
import type { ContextCompactorOptions } from "@june/loop";
import { AuditSessionAlerter, RunJobHandler, Scheduler, type TickLock } from "@june/scheduler";
import { SessionManager } from "@june/session";
import {
  SqliteMessageRepository,
  SqliteMemoryRepository,
  SqliteRunRepository,
  SqliteScheduleFirer,
  SqliteScheduleRepository,
  SqliteSessionRepository,
  SqliteToolCallRepository,
  type JuneDb,
} from "@june/store";
import { UnattendedApprovalPause } from "./unattended-approvals.ts";

/** What the worker needs to run Schedules. Optional: a worker without it never ticks and never claims Run Jobs. */
export interface RunsDeps {
  /** Its `main` Tier serves the Run's Loop. */
  readonly gateway: IModelGateway;
  /** Recall embeds the prompt. */
  readonly embedder: IEmbedder;
  readonly soul: SoulProvider;
  readonly recall: RecallConfig;
  readonly historyTokens: number;
  readonly inputMaxChars: number;
  readonly sandboxes: ISandboxFactory;
  /** Gate 2's Policies, from `loadPolicies(config)`: the API loads the same. Must hold `scheduler`. */
  readonly policies: Partial<Record<Principal, Policy>>;
  readonly outputMaxChars: number;
  readonly prices: ModelPriceTable;
  readonly compaction: ContextCompactorOptions;
  readonly warn: (message: string) => void;
  /** Tools registered after the built-ins. The scheduler Policy decides whether any is offered. */
  readonly extraTools?: readonly ITool[];
  /** Counts the Run Loop's Gate 2 verdicts and model cost. */
  readonly metrics?: IMetrics;
}

interface Collaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly tracer: ITracer;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  readonly tickLock: TickLock;
}

export interface Runs {
  readonly handler: RunJobHandler;
  readonly scheduler: Scheduler;
}

/**
 * The worker's own Loop (ADR-0006): the same `createLoop` the API calls, so Gate 2 is wired
 * identically, with an Approval pause that is never used.
 */
export function createRunLoop(deps: RunsDeps, { audit, events, tracer, clock, ids }: Pick<Collaborators, "audit" | "events" | "tracer" | "clock" | "ids">): ILoopRunner {
  return createLoop({
    gateway: deps.gateway,
    sandboxes: deps.sandboxes,
    audit,
    events,
    tracer,
    approvals: new UnattendedApprovalPause(),
    policies: deps.policies,
    outputMaxChars: deps.outputMaxChars,
    prices: deps.prices,
    warn: deps.warn,
    compaction: deps.compaction,
    ...(deps.extraTools ? { extraTools: deps.extraTools } : {}),
    ...(deps.metrics ? { metrics: deps.metrics } : {}),
    clock,
    ids,
  });
}

/** Builds the Scheduler and the Run handler over the real store; the worker and the evals share it. */
export function createRuns(deps: RunsDeps, collaborators: Collaborators): Runs {
  const { db, audit, events, tracer, clock, ids, tickLock } = collaborators;
  const policy = deps.policies.scheduler;
  if (!policy) throw new Error("Invalid policy: no policy for the scheduler principal");
  const schedules = new SqliteScheduleRepository(db);
  const { context } = createContext({
    soul: deps.soul,
    historyTokens: deps.historyTokens,
    recall: deps.recall,
    memories: new SqliteMemoryRepository(db),
    embedder: deps.embedder,
    tracer,
    clock,
  });
  const sessions = new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db), ids, clock);
  const handler = new RunJobHandler({
    schedules,
    runs: new SqliteRunRepository(db),
    sessions,
    alerter: new AuditSessionAlerter({ audit, sessions, clock }),
    toolCalls: new SqliteToolCallRepository(db),
    audit,
    tracer,
    loop: createRunLoop(deps, { audit, events, tracer, clock, ids }),
    policy,
    context,
    gates: createGates({ audit, events, clock, tracer, inputMaxChars: deps.inputMaxChars }),
    clock,
  });
  const scheduler = new Scheduler({ schedules, firer: new SqliteScheduleFirer(db), audit, lock: tickLock, clock, ids });
  return { handler, scheduler };
}
