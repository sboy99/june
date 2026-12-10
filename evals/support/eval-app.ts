import { createApp } from "@app/api/app.ts";
import type { HealthDeps } from "@app/api/health/index.ts";
import { createContext, createVersionCache } from "@app/api/shared/context.ts";
import { createGates } from "@app/api/shared/gates.ts";
import type { InboundDeps } from "@app/api/shared/inbound.ts";
import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { passThroughGates } from "@app/api/shared/pass-through-gates.ts";
import { createTestLoop, TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { createUserData } from "@app/api/shared/user-data.ts";
import { AffectTracker } from "@june/affect";
import type { ApprovalPause } from "@june/approvals";
import {
  loadAffectConfig,
  loadMemoryWriteConfig,
  loadRecallConfig,
  loadSkillUseConfig,
  loadToolsetConfig,
  type RecallConfig,
  type ToolsetConfig,
} from "@june/config";
import { SoulProvider } from "@june/context";
import type {
  Budgets,
  ContextWindow,
  EmbeddingVersion,
  IAffectRepository,
  IAuditLog,
  IClock,
  IEmbedder,
  IFeedbackRepository,
  IIdGenerator,
  ILogger,
  IMemoryRepository,
  IMetrics,
  IModelGateway,
  IRunRepository,
  IScheduleRepository,
  ISkillInjectionRepository,
  ISkillRepository,
  ISkillStore,
  ITool,
  ModelPriceTable,
  Policy,
} from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FeedbackRecorder } from "@june/feedback";
import { FakeEmbedder, QueryEmbeddingCache } from "@june/gateway";
import type { InFlight } from "@june/lifecycle";
import type { ActiveVersionCache } from "@june/memory";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { FakeSandboxFactory, type FakeSandboxOptions } from "@june/sandbox";
import { SessionManager } from "@june/session";
import {
  type JuneDb,
  SqliteAffectRepository,
  SqliteApprovalRepository,
  SqliteAuditLog,
  SqliteFeedbackRepository,
  SqliteJobStore,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteRunRepository,
  SqliteScheduleRepository,
  SqliteSessionRepository,
  SqliteSessionSummaryRepository,
  SqliteSkillRepository,
  SqliteToolCallRepository,
  SqliteUserRepository,
} from "@june/store";
import type { UserDataService } from "@june/userdata";

const INPUT_MAX_CHARS = 8000;

/** The Embedding version hard Evals seed and recall with (`FakeEmbedder` serves any dimension). */
export const EVAL_EMBEDDING_VERSION: EmbeddingVersion = { model: "fake-embed", dim: 32 };

/** Memory wiring for an eval app. Memories live in `SqliteMemoryRepository` over the same db. */
export interface EvalMemoryOptions {
  /** Defaults to `FakeEmbedder`. Swap in a failing one to test a Turn with the embedder down. */
  readonly embedder?: IEmbedder;
  /** Defaults to the production defaults (`loadRecallConfig({})`). */
  readonly recall?: RecallConfig;
  /** Active-version cache TTL; defaults to 0 so a test sees a switch at once. */
  readonly versionTtlMs?: number;
  /** Toolset selection settings; defaults to the production defaults (`loadToolsetConfig({})`). */
  readonly toolsets?: ToolsetConfig;
}

export interface EvalAppOptions {
  readonly db: JuneDb;
  readonly userId: string;
  readonly gateway: IModelGateway;
  /** `none` swaps the real Gates for pass-through, to prove a missing guard is caught. */
  readonly guards?: "real" | "none";
  /** Files and scripted commands of the Sessions' FakeSandbox. */
  readonly sandbox?: FakeSandboxOptions;
  readonly outputMaxChars?: number;
  /** Overrides the default Policy budgets, to drive a Loop into a cap. */
  readonly budgets?: Budgets;
  /** Extra tools (e.g. MCP) registered in the production Loop, and the Policy that governs them. */
  readonly extraTools?: readonly ITool[];
  readonly policy?: Policy;
  /** Replaces the sub-agent Policy. */
  readonly subagentPolicy?: Policy;
  readonly prices?: ModelPriceTable;
  readonly warn?: (message: string) => void;
  /** The `main` Tier window the context and the Loop budget against; defaults to `TEST_WINDOW`. */
  readonly window?: ContextWindow;
  readonly onEcho?: (body: string) => void | Promise<void>;
  /** Where request log lines go; omit and nothing is logged. */
  readonly logger?: ILogger;
  /** Receives the app's measurements; omit and nothing is measured. */
  readonly metrics?: IMetrics;
  /** Tracks running Turns, as the API does, so a shutdown can drain them. */
  readonly inFlight?: InFlight;
  /** Mounts `/healthz` and `/readyz`. */
  readonly health?: HealthDeps["health"];
  /** Inbound protection, as `apps/api/main.ts` wires it: bearer tokens, the message rate limit and Idempotency keys. */
  readonly inbound?: InboundDeps;
  readonly memory?: EvalMemoryOptions;
  /** Affect on (default) puts the tone hint in the context; off builds the same app without it. */
  readonly affect?: "on" | "off";
  /** Clock for Affect decay, Feedback timestamps and the app; defaults to the system clock. */
  readonly clock?: IClock;
  /** Ids for new rows; defaults to ULIDs over `clock`. */
  readonly ids?: IIdGenerator;
  /** The read-only Skill file reader behind `/skills`; defaults to one that finds nothing. */
  readonly skillFiles?: Pick<ISkillStore, "read">;
  /** Turns on Session summaries with this cap (`JUNE_SUMMARY_TOKENS`): the block is read from the db and replies queue `session.summarize`. */
  readonly summaryTokens?: number;
  /** Gate 1 size cap (`JUNE_INPUT_MAX_CHARS`); the context budgets the next Turn for a message this long. */
  readonly inputMaxChars?: number;
  /** Mounts `POST /user/export` and `DELETE /user` over the production sources, with this Skill directory. */
  readonly userData?: { readonly skillsDir: string; readonly workspaceRoot: string };
}

export interface EvalApp {
  readonly app: ReturnType<typeof createApp>;
  readonly tracer: Tracer;
  readonly exporter: InMemorySpanExporter;
  readonly audit: IAuditLog;
  readonly sessions: SessionManager;
  readonly sandboxes: FakeSandboxFactory;
  /** The Loop's ApprovalPause, so a test can call `recover()` as a restarted process would. */
  readonly approvals: ApprovalPause;
  /** Seed Memories here directly (the write path is not part of the app). */
  readonly memories: IMemoryRepository;
  readonly embedder: IEmbedder;
  /** Seed Schedules and Runs here directly (Schedules are created by the cronjob tool, not the API). */
  readonly schedules: IScheduleRepository;
  readonly runs: IRunRepository;
  /** Read stored Feedback here. */
  readonly feedback: IFeedbackRepository;
  /** Read and seed Affect here. */
  readonly affectRepository: IAffectRepository;
  /** The app's active Embedding version cache. */
  readonly versions: ActiveVersionCache;
  /** The Skill index the `/skills` routes read; seed Skills here directly. */
  readonly skillRepository: ISkillRepository & ISkillInjectionRepository;
  /** Present when `userData` was requested. */
  readonly userData?: UserDataService;
}

/**
 * Factory for the API app the evals drive. Gates come from `createGates`, the same factory
 * `apps/api/main.ts` uses, so the evals exercise production guard wiring.
 */
export async function createEvalApp({
  db,
  userId,
  gateway,
  guards = "real",
  onEcho,
  logger,
  metrics,
  inFlight,
  health,
  inbound,
  sandbox,
  outputMaxChars,
  budgets,
  extraTools,
  policy,
  subagentPolicy,
  prices,
  warn,
  window = TEST_WINDOW,
  memory = {},
  affect: affectMode = "on",
  clock = new SystemClock(),
  ids = new UlidGenerator(clock),
  skillFiles = { read: async () => null },
  summaryTokens,
  inputMaxChars = INPUT_MAX_CHARS,
  userData: userDataOptions,
}: EvalAppOptions): Promise<EvalApp> {
  const exporter = new InMemorySpanExporter();
  const tracer = new Tracer(exporter, clock);
  const audit = new SqliteAuditLog(db);
  await new SqliteUserRepository(db).upsert(userId, clock.now().toISOString());
  const sessions = new SessionManager(
    new SqliteSessionRepository(db),
    new SqliteMessageRepository(db),
    ids,
    clock,
  );
  const soul = await SoulProvider.load("soul", async () => "soul");
  const memories = new SqliteMemoryRepository(db);
  const embedder = memory.embedder ?? new FakeEmbedder();
  const { admin } = createMemoryWrite({
    repo: memories,
    embedder,
    wantedVersion: EVAL_EMBEDDING_VERSION,
    audit,
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
    clock,
    ids,
  });
  const affectRepository = new SqliteAffectRepository(db);
  const affect = new AffectTracker({
    affect: affectRepository,
    config: loadAffectConfig({}),
    clock,
  });
  const skillRepository = new SqliteSkillRepository(db);
  // As in main.ts: Recall, Skill matching and toolset selection embed the query once and share it.
  const queryEmbedder = new QueryEmbeddingCache(embedder);
  const versions = createVersionCache(memories, clock, memory.versionTtlMs ?? 0);
  const gates =
    guards === "none"
      ? passThroughGates
      : createGates({
          audit,
          events: new InProcessEventBus(),
          clock,
          tracer,
          inputMaxChars,
          ...(metrics ? { metrics } : {}),
        });
  const schedules = new SqliteScheduleRepository(db);
  const runs = new SqliteRunRepository(db);
  const testLoop = createTestLoop({
    schedules,
    skillManage: { skills: skillRepository, jobs: new SqliteJobStore(db) },
    clock,
    ids,
    gateway,
    audit,
    tracer,
    toolCalls: new SqliteToolCallRepository(db),
    toolsets: {
      embedder: queryEmbedder,
      versions,
      config: memory.toolsets ?? loadToolsetConfig({}),
    },
    ...(sandbox ? { sandbox } : {}),
    ...(outputMaxChars ? { outputMaxChars } : {}),
    approvalRepository: new SqliteApprovalRepository(db),
    ...(budgets ? { budgets } : {}),
    ...(extraTools ? { extraTools } : {}),
    ...(policy ? { policy } : {}),
    ...(subagentPolicy ? { subagentPolicy } : {}),
    ...(prices ? { prices } : {}),
    ...(metrics ? { metrics } : {}),
    ...(warn ? { warn } : {}),
    window,
  });
  const { context, summaryTrigger } = createContext({
    skills: { repository: skillRepository, files: skillFiles, config: loadSkillUseConfig({}) },
    ...(affectMode === "on" ? { tone: affect } : {}),
    soul,
    window,
    ...(summaryTokens === undefined
      ? {}
      : { summary: { summaries: new SqliteSessionSummaryRepository(db), tokens: summaryTokens } }),
    recall: memory.recall ?? loadRecallConfig({}),
    memories,
    versions,
    embedder: queryEmbedder,
    tracer,
    clock,
    inputMaxChars,
    tools: testLoop.loop,
  });
  const feedback = new SqliteFeedbackRepository(db);
  const userData = userDataOptions
    ? createUserData({
        db,
        audit,
        admin,
        memories,
        skills: skillRepository,
        skillFiles,
        skillsDir: userDataOptions.skillsDir,
        workspaceRoot: userDataOptions.workspaceRoot,
        clock,
        ids,
      })
    : undefined;
  const app = createApp({
    ...(userData ? { userData } : {}),
    jobs: new SqliteJobStore(db),
    skills: skillRepository,
    skillInjections: skillRepository,
    skillFiles,
    feedback: new FeedbackRecorder({
      sessions: new SqliteSessionRepository(db),
      messages: new SqliteMessageRepository(db),
      feedback,
      affect,
      clock,
      ids,
    }),
    affect,
    learning: { feedback, affect: affectRepository },
    schedules,
    runs,
    admin,
    audit,
    tracer,
    sessions,
    userId,
    ...testLoop,
    context,
    ...(summaryTrigger ? { summaryTrigger } : {}),
    gates,
    ...(onEcho ? { onEcho } : {}),
    ...(logger ? { logger } : {}),
    ...(metrics ? { metrics } : {}),
    ...(inFlight ? { inFlight } : {}),
    ...(health ? { health } : {}),
    ...inbound,
  });
  return {
    app,
    tracer,
    exporter,
    audit,
    sessions,
    sandboxes: testLoop.sandboxes,
    approvals: testLoop.approvals,
    memories,
    embedder,
    versions,
    schedules,
    runs,
    feedback,
    affectRepository,
    skillRepository,
    ...(userData ? { userData } : {}),
  };
}
