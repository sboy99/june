import type { EventsDeps } from "@app/api/events";
import type { HealthDeps } from "@app/api/health";
import type { createHonoApp } from "@app/api/hono.ts";
import type { TurnTiming } from "@app/api/sessions";
import type { InboundDeps } from "@app/api/shared/inbound.ts";
import type { ApprovalPause } from "@june/approvals";
import type { RecallConfig, ToolsetConfig } from "@june/config";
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
import type { InFlight } from "@june/lifecycle";
import type { ActiveVersionCache } from "@june/memory";
import type { InMemorySpanExporter, Tracer } from "@june/obs";
import type { FakeSandboxFactory, FakeSandboxOptions } from "@june/sandbox";
import type { SessionManager } from "@june/session";
import type { JuneDb } from "@june/store";
import type { UserDataService } from "@june/userdata";

export const INPUT_MAX_CHARS = 8000;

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
  /** How long a dropped Turn waits for a reader, and a finished one is kept; the API's defaults when absent. */
  readonly turnTiming?: TurnTiming;
  /** Mounts `/healthz` and `/readyz`. */
  readonly health?: HealthDeps["health"];
  /** How `/events` streams are timed and ended; the API's defaults when absent. */
  readonly events?: Pick<EventsDeps, "eventTiming" | "closing" | "maxStreams">;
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
  readonly app: ReturnType<typeof createHonoApp>;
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
