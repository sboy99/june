import { createApp } from "@app/api/app.ts";
import { createGates } from "@app/api/shared/gates.ts";
import { passThroughGates } from "@app/api/shared/pass-through-gates.ts";
import { createTestLoop } from "@app/api/shared/test-loop.ts";
import type { ApprovalPause } from "@june/approvals";
import { ContextBuilder, PersonaProvider } from "@june/context";
import type { Budgets, IAuditLog, IModelGateway, ITool, ModelPriceTable, Policy } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { FakeSandboxFactory, type FakeSandboxOptions } from "@june/sandbox";
import { SessionManager } from "@june/session";
import {
  type JuneDb,
  SqliteApprovalRepository,
  SqliteAuditLog,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteToolCallRepository,
  SqliteUserRepository,
} from "@june/store";

const INPUT_MAX_CHARS = 8000;
const HISTORY_TOKENS = 1000;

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
  readonly prices?: ModelPriceTable;
  readonly warn?: (message: string) => void;
  readonly contextWindowTokens?: number;
  readonly onEcho?: (body: string) => void | Promise<void>;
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
  sandbox,
  outputMaxChars,
  budgets,
  extraTools,
  policy,
  prices,
  warn,
  contextWindowTokens,
}: EvalAppOptions): Promise<EvalApp> {
  const exporter = new InMemorySpanExporter();
  const tracer = new Tracer(exporter);
  const audit = new SqliteAuditLog(db);
  await new SqliteUserRepository(db).upsert(userId, new Date().toISOString());
  const sessions = new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db));
  const persona = await PersonaProvider.load("persona", async () => "persona");
  const gates =
    guards === "none"
      ? passThroughGates
      : createGates({ audit, events: new InProcessEventBus(), tracer, inputMaxChars: INPUT_MAX_CHARS });
  const testLoop = createTestLoop({
    gateway,
    audit,
    tracer,
    toolCalls: new SqliteToolCallRepository(db),
    ...(sandbox ? { sandbox } : {}),
    ...(outputMaxChars ? { outputMaxChars } : {}),
    approvalRepository: new SqliteApprovalRepository(db),
    ...(budgets ? { budgets } : {}),
    ...(extraTools ? { extraTools } : {}),
    ...(policy ? { policy } : {}),
    ...(prices ? { prices } : {}),
    ...(warn ? { warn } : {}),
    ...(contextWindowTokens ? { contextWindowTokens } : {}),
  });
  const app = createApp({
    audit,
    tracer,
    sessions,
    userId,
    ...testLoop,
    context: new ContextBuilder(persona, HISTORY_TOKENS),
    gates,
    ...(onEcho ? { onEcho } : {}),
  });
  return { app, tracer, exporter, audit, sessions, sandboxes: testLoop.sandboxes, approvals: testLoop.approvals };
}
