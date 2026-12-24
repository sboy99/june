import { createHonoApp } from "@app/api/hono.ts";
import { createGates } from "@app/api/shared/gates.ts";
import { passThroughGates } from "@app/api/shared/pass-through-gates.ts";
import { TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { createUserData } from "@app/api/shared/user-data.ts";
import { AffectTracker } from "@june/affect";
import { loadAffectConfig } from "@june/config";
import { SoulProvider } from "@june/context";
import { InProcessEventBus } from "@june/events";
import { FeedbackRecorder } from "@june/feedback";
import { ArgsRedactionCheck } from "@june/guard";
import { FanOutSpanExporter, InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { SessionManager } from "@june/session";
import {
  SqliteAffectRepository,
  SqliteApprovalReader,
  SqliteAuditLog,
  SqliteFeedbackRepository,
  SqliteJobStore,
  SqliteLiveEventLog,
  SqliteMessageRepository,
  SqliteSessionReader,
  SqliteSessionRepository,
  SqliteSkillRepository,
  SqliteTraceStore,
  SqliteUserRepository,
} from "@june/store";

import { type EvalApp, type EvalAppOptions, INPUT_MAX_CHARS } from "./eval-app-types.ts";
import { buildEvalContext } from "./eval-context.ts";
import { buildEvalLoop } from "./eval-loop.ts";
import { buildEvalMemory } from "./eval-memory.ts";

export {
  EVAL_EMBEDDING_VERSION,
  type EvalApp,
  type EvalAppOptions,
  type EvalMemoryOptions,
} from "./eval-app-types.ts";

/**
 * Factory for the API app the evals drive. Gates come from `createGates`, the same factory
 * `apps/api/main.ts` uses, so the evals exercise production guard wiring.
 */
export async function createEvalApp(options: EvalAppOptions): Promise<EvalApp> {
  const {
    db,
    userId,
    gateway,
    guards = "real",
    onEcho,
    logger,
    metrics,
    inFlight,
    turnTiming,
  } = options;
  const { health, inbound, memory = {}, userData: userDataOptions } = options;
  const { clock = new SystemClock(), inputMaxChars = INPUT_MAX_CHARS } = options;
  const { ids = new UlidGenerator(clock), skillFiles = { read: async () => null } } = options;
  const exporter = new InMemorySpanExporter();
  const traces = new SqliteTraceStore(db);
  const tracer = new Tracer(
    new FanOutSpanExporter([exporter, traces], (error) => {
      throw error;
    }),
    clock,
  );
  const audit = new SqliteAuditLog(db);
  await new SqliteUserRepository(db).upsert(userId, clock.now().toISOString());
  const sessions = new SessionManager(
    new SqliteSessionRepository(db),
    new SqliteMessageRepository(db),
    ids,
    clock,
  );
  const soul = await SoulProvider.load("soul", async () => "soul");
  const { memories, embedder, admin, writer, gate3, queryEmbedder, versions } = buildEvalMemory({
    db,
    memory,
    audit,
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
  const { testLoop, schedules, runs } = buildEvalLoop({
    db,
    options: { ...options, window: options.window ?? TEST_WINDOW },
    gateway,
    audit,
    tracer,
    clock,
    ids,
    skillRepository,
    queryEmbedder,
    versions,
  });
  const { context, summaryTrigger } = buildEvalContext({
    db,
    options,
    skillRepository,
    skillFiles,
    affect,
    soul,
    memories,
    versions,
    queryEmbedder,
    tracer,
    clock,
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
  const app = createHonoApp({
    ...(userData ? { userData } : {}),
    jobs: new SqliteJobStore(db),
    traces,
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
    scheduleTextCheck: new ArgsRedactionCheck(),
    runs,
    admin,
    writer,
    gate3,
    liveEvents: new SqliteLiveEventLog(db),
    approvalReader: new SqliteApprovalReader(db),
    ...options.events,
    audit,
    tracer,
    sessions,
    history: new SqliteSessionReader(db),
    userId,
    ...testLoop,
    context,
    ...(summaryTrigger ? { summaryTrigger } : {}),
    gates,
    ...(onEcho ? { onEcho } : {}),
    ...(logger ? { logger } : {}),
    ...(metrics ? { metrics } : {}),
    ...(inFlight ? { inFlight } : {}),
    ...(turnTiming ? { turnTiming } : {}),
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
