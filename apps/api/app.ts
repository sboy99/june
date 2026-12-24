import { type Config, type Env, loadInboundConfig } from "@june/config";
import type { IModelGateway } from "@june/core";
import { FeedbackRecorder } from "@june/feedback";
import { ArgsRedactionCheck } from "@june/guard";
import { HealthService } from "@june/health";
import { assertAuthPosture, TokenAuth, TokenBucketLimiter } from "@june/inbound";
import { InFlight } from "@june/lifecycle";
import { SessionManager } from "@june/session";
import {
  SqliteApiTokenRepository,
  SqliteApprovalReader,
  SqliteLiveEventLog,
  SqliteMessageRepository,
  SqliteRunRepository,
  SqliteSessionReader,
  SqliteSessionRepository,
  SqliteWorkerHeartbeat,
} from "@june/store";

import type { Agent } from "./agent.ts";
import { createHonoApp } from "./hono.ts";
import type { Learning } from "./learning.ts";
import type { Platform } from "./platform.ts";
import { createGates } from "./shared/gates.ts";
import { createInboundDeduper } from "./shared/idempotency.ts";
import { createUserData } from "./shared/user-data.ts";

export interface AppDeps {
  readonly config: Config;
  readonly env: Env;
  readonly platform: Platform;
  readonly learning: Learning;
  readonly agent: Agent;
  readonly gateway: IModelGateway;
}

/** The Hono app with its inbound guards (auth, rate limit, dedupe), health probes and every route's collaborators. */
export async function createApp({ config, env, platform, learning, agent, gateway }: AppDeps) {
  const { db, clock, ids, traces, tracer, metrics, logger, audit, events } = platform;
  const sessions = new SessionManager(
    new SqliteSessionRepository(db),
    new SqliteMessageRepository(db),
    ids,
    clock,
  );
  const inFlight = new InFlight();
  // Aborted at shutdown, which ends the open `/events` streams.
  const eventStreams = new AbortController();
  const health = new HealthService({
    clock,
    ids,
    gateway,
    heartbeat: new SqliteWorkerHeartbeat(db),
    checkDb: () => db.ping(),
    checkVec: () => void db.vecVersion(),
    logger,
  });
  const inboundConfig = loadInboundConfig(env);
  const tokenAuth = new TokenAuth(new SqliteApiTokenRepository(db), ids, clock);
  // A non-loopback HOST with no API token refuses to start (ConfigError); loopback with none stays open and says so.
  const authMode = await assertAuthPosture(tokenAuth, config.host);
  if (authMode === "open")
    logger.warn(
      "auth mode open: no API token exists, so every route is unauthenticated; run `june token create` to require one",
    );
  else logger.info("auth mode token: every route except /healthz and /readyz needs a bearer token");
  const userData = createUserData({
    db,
    audit,
    admin: learning.admin,
    memories: learning.memoryRepository,
    skills: learning.skillRepository,
    skillFiles: learning.skillReader,
    skillsDir: config.skillsDir,
    workspaceRoot: config.workspaceRoot,
    clock,
    ids,
  });
  const app = createHonoApp({
    userData,
    logger,
    metrics,
    health,
    auth: tokenAuth,
    limiter: new TokenBucketLimiter(inboundConfig.rate, clock),
    deduper: createInboundDeduper(db, clock, inboundConfig.idempotencyTtlMs),
    webOrigin: inboundConfig.webOrigin,
    inFlight,
    liveEvents: new SqliteLiveEventLog(db),
    closing: eventStreams.signal,
    approvalReader: new SqliteApprovalReader(db),
    feedback: new FeedbackRecorder({
      sessions: new SqliteSessionRepository(db),
      messages: new SqliteMessageRepository(db),
      feedback: learning.feedbackRepository,
      affect: learning.affect,
      clock,
      ids,
    }),
    affect: learning.affect,
    admin: learning.admin,
    writer: learning.writer,
    gate3: learning.gate3,
    jobs: agent.jobStore,
    skills: learning.skillRepository,
    skillInjections: learning.skillRepository,
    skillFiles: learning.skillReader,
    learning: { feedback: learning.feedbackRepository, affect: learning.affectRepository },
    schedules: agent.schedules,
    scheduleTextCheck: new ArgsRedactionCheck(),
    runs: new SqliteRunRepository(db),
    audit,
    traces,
    tracer,
    sessions,
    history: new SqliteSessionReader(db),
    userId: config.userId,
    clock,
    ids,
    approvals: agent.approvals,
    loop: agent.loop,
    policy: agent.userPolicy,
    toolCalls: agent.toolCalls,
    context: agent.context,
    ...(agent.summaryTrigger ? { summaryTrigger: agent.summaryTrigger } : {}),
    gates: createGates({
      audit,
      events,
      clock,
      tracer,
      inputMaxChars: config.inputMaxChars,
      metrics,
    }),
  });
  return { app, inFlight, eventStreams };
}
