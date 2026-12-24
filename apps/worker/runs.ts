import { createContext, createVersionCache } from "@app/api/shared/context.ts";
import { createGates } from "@app/api/shared/gates.ts";
import { createLoop, type ToolsetDeps } from "@app/api/shared/loop.ts";
import { assertContextFits } from "@app/api/shared/windows.ts";
import type { RecallConfig, TierWindow, ToolsetConfig } from "@june/config";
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
  IToolOffer,
  ITracer,
  ModelPriceTable,
  Policy,
  Principal,
} from "@june/core";
import { QueryEmbeddingCache } from "@june/gateway";
import { narrowToCeiling } from "@june/guard";
import { AuditSessionAlerter, RunJobHandler, Scheduler, type TickLock } from "@june/scheduler";
import { SessionManager } from "@june/session";
import {
  type JuneDb,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteRunRepository,
  SqliteScheduleFirer,
  SqliteScheduleRepository,
  SqliteSessionRepository,
  SqliteSkillRepository,
  SqliteToolCallRepository,
} from "@june/store";
import { TurnRunner } from "@june/turn";

import { UnattendedApprovalPause } from "./unattended-approvals.ts";

/** What the worker needs to run Schedules. Optional: a worker without it never ticks and never claims Run Jobs. */
export interface RunsDeps {
  /** Its `main` Tier serves the Run's Loop. */
  readonly gateway: IModelGateway;
  /** Recall embeds the prompt. */
  readonly embedder: IEmbedder;
  readonly soul: SoulProvider;
  readonly recall: RecallConfig;
  /** The `main` Tier window; checked at startup to hold the reserve, Soul, pinned tools and minimum history. */
  readonly window: TierWindow;
  readonly inputMaxChars: number;
  readonly sandboxes: ISandboxFactory;
  /** Gate 2's Policies, from `loadPolicies(config)`: the API loads the same. Must hold `scheduler`. */
  readonly policies: Partial<Record<Principal, Policy>>;
  readonly outputMaxChars: number;
  readonly prices: ModelPriceTable;
  readonly warn: (message: string) => void;
  /** Tools registered after the built-ins. The scheduler Policy decides whether any is offered. */
  readonly extraTools?: readonly ITool[];
  /** Counts the Run Loop's Gate 2 verdicts and model cost. */
  readonly metrics?: IMetrics;
  /** Toolset selection for Runs and their sub-agents, matched on the Schedule prompt. Absent: every granted tool. */
  readonly toolsets?: ToolsetConfig;
}

type LoopCollaborators = Pick<Collaborators, "audit" | "events" | "tracer" | "clock" | "ids">;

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
export class RunLoopFactory {
  constructor(
    private readonly deps: RunsDeps,
    private readonly collaborators: LoopCollaborators,
  ) {}

  public create(toolsets?: ToolsetDeps): ILoopRunner & IToolOffer {
    const { deps } = this;
    const { audit, events, tracer, clock, ids } = this.collaborators;
    return createLoop({
      ...(toolsets ? { toolsets } : {}),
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
      window: deps.window,
      ...(deps.extraTools ? { extraTools: deps.extraTools } : {}),
      ...(deps.metrics ? { metrics: deps.metrics } : {}),
      clock,
      ids,
    });
  }
}

/** Builds the Scheduler and the Run handler over the real store; the worker and the evals share it. */
export class RunsFactory {
  constructor(
    private readonly deps: RunsDeps,
    private readonly collaborators: Collaborators,
  ) {}

  public create(): Runs {
    const { deps } = this;
    const { db, audit, events, tracer, clock, ids, tickLock } = this.collaborators;
    const policy = deps.policies.scheduler;
    if (!policy) throw new Error("Invalid policy: no policy for the scheduler principal");
    const schedules = new SqliteScheduleRepository(db);
    // Recall and toolset selection both embed the Schedule prompt; the cache makes that one call.
    const embedder = new QueryEmbeddingCache(deps.embedder);
    const memories = new SqliteMemoryRepository(db);
    const versions = createVersionCache(memories, clock);
    // No tool step: a Run's Loop selects its tools on the Schedule prompt.
    const { context } = createContext({
      soul: deps.soul,
      window: deps.window,
      recall: deps.recall,
      memories,
      versions,
      embedder,
      tracer,
      clock,
      inputMaxChars: deps.inputMaxChars,
    });
    const sessions = new SessionManager(
      new SqliteSessionRepository(db),
      new SqliteMessageRepository(db),
      ids,
      clock,
    );
    const toolsets = deps.toolsets ? { embedder, versions, config: deps.toolsets } : undefined;
    const loop = new RunLoopFactory(deps, { audit, events, tracer, clock, ids }).create(toolsets);
    assertContextFits({ main: deps.window }, deps.soul, loop, policy);
    const handler = new RunJobHandler({
      schedules,
      runs: new SqliteRunRepository(db),
      sessions,
      alerter: new AuditSessionAlerter({ audit, sessions, clock }),
      audit,
      tracer,
      turns: new TurnRunner({
        context,
        sessions,
        gates: createGates({ audit, events, clock, tracer, inputMaxChars: deps.inputMaxChars }),
        loop,
        toolCalls: new SqliteToolCallRepository(db),
        skillInjections: new SqliteSkillRepository(db),
        narrowToCeiling,
        clock,
      }),
      policy,
      clock,
    });
    const scheduler = new Scheduler({
      schedules,
      firer: new SqliteScheduleFirer(db),
      audit,
      lock: tickLock,
      clock,
      ids,
    });
    return { handler, scheduler };
  }
}
