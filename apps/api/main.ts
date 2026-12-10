import { createInboundDeduper } from "@app/api/shared/idempotency.ts";
import { createSecretStore, validateStartupWithDefaults } from "@app/api/shared/startup.ts";
// API composition root: the only place collaborators are constructed.
import { AffectTracker } from "@june/affect";
import { ApprovalPause } from "@june/approvals";
import {
  assertSecretsReadable,
  DEFAULT_SECRET_SCOPES,
  loadAffectConfig,
  loadConfig,
  loadInboundConfig,
  loadMcpServersFile,
  loadMemoryWriteConfig,
  loadPolicies,
  loadRecallConfig,
  loadSessionSummaryConfig,
  loadSkillUseConfig,
  loadToolsetConfig,
  mcpSecretScope,
  secretScopesWithMcp,
} from "@june/config";
import { SoulProvider } from "@june/context";
import { safeErrorText } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FeedbackRecorder } from "@june/feedback";
import { QueryEmbeddingCache } from "@june/gateway";
import { redactSecretsAndPii } from "@june/guard";
import { HealthService } from "@june/health";
import { assertAuthPosture, TokenAuth, TokenBucketLimiter } from "@june/inbound";
import { InFlight, Lifecycle } from "@june/lifecycle";
import { connectMcpClient, createHttpTransport } from "@june/mcp";
import { FileSpanExporter, InMemoryMetrics, JsonLogger, MetricsFlusher, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { PromptRegistry } from "@june/prompts";
import { SessionManager } from "@june/session";
import {
  JuneDb,
  SqliteAffectRepository,
  SqliteApiTokenRepository,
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
  SqliteWorkerHeartbeat,
} from "@june/store";
import { loadMcpTools } from "@june/tools";

import { createApp } from "./app.ts";
import { createContext, createVersionCache } from "./shared/context.ts";
import { createGates } from "./shared/gates.ts";
import { createLoop } from "./shared/loop.ts";
import { createMemoryWrite } from "./shared/memory.ts";
import { createModels } from "./shared/models.ts";
import { createDockerSandboxes } from "./shared/sandboxes.ts";
import { registerApiShutdown } from "./shared/shutdown.ts";
import { GitSkillReader } from "./shared/skill-reader.ts";
import { createUserData } from "./shared/user-data.ts";
import { assertContextFits, resolveWindows } from "./shared/windows.ts";

const METRICS_FLUSH_MS = 15_000;
const SHUTDOWN_HOOK_TIMEOUT_MS = 40_000;

const env = process.env;
// Every bad variable, unreadable resource and out-of-scope secret is reported at once, before anything starts.
await validateStartupWithDefaults(env);
const config = loadConfig(env);
// Weights that do not sum to 1 fail startup in validateStartup above.
const recall = loadRecallConfig(env);
const skillUse = loadSkillUseConfig(env);
const mcpServers = config.mcpServersFile ? await loadMcpServersFile(config.mcpServersFile) : [];
const secrets = createSecretStore(env, secretScopesWithMcp(mcpServers, DEFAULT_SECRET_SCOPES));
assertSecretsReadable(
  secrets,
  mcpServers.flatMap(({ name, secret }) =>
    secret ? [{ name: secret, scope: mcpSecretScope(name) }] : [],
  ),
);
const soul = await SoulProvider.load(config.soulFile, (path) => Bun.file(path).text());
const db = JuneDb.open(config.dbPath);
const clock = new SystemClock();
const ids = new UlidGenerator(clock);
const tracer = new Tracer(new FileSpanExporter(config.traceFile), clock);
const metrics = new InMemoryMetrics();
new MetricsFlusher(metrics, config.metricsFile, clock).start(METRICS_FLUSH_MS);
const logger = new JsonLogger({
  level: config.logLevel,
  clock,
  redact: redactSecretsAndPii,
});
await new SqliteUserRepository(db).upsert(config.userId, clock.now().toISOString());
const sessions = new SessionManager(
  new SqliteSessionRepository(db),
  new SqliteMessageRepository(db),
  ids,
  clock,
);
// Passing the real Tracer as ITracer is the type-check that it satisfies the core interface.
const audit = new SqliteAuditLog(db);
// JUNE_FAKE_MODEL=1 swaps in the scripted fakes here, so the whole app runs offline.
const { gateway, embedder, embedVersion } = createModels({
  config,
  env,
  secrets,
  tracer,
  clock,
  audit,
  logger,
  metrics,
});
// Each Tier's window and output reserve; a window too small for the Soul and pinned tools fails startup below.
const windows = resolveWindows({
  config,
  env,
  warn: (message) => logger.warn(message),
});
const memoryRepository = new SqliteMemoryRepository(db);
const skillRepository = new SqliteSkillRepository(db);
const skillReader = new GitSkillReader(config.skillsDir);
// Affect changes tone only: the Context builder reads it for one hint; Gate 2 and the Policy never do.
const affectRepository = new SqliteAffectRepository(db);
const feedbackRepository = new SqliteFeedbackRepository(db);
const affect = new AffectTracker({ affect: affectRepository, config: loadAffectConfig(), clock });
// The context recalls once per Turn with the active Embedding version (read from kv, cached briefly).
// Recall, Skill matching and toolset selection embed each Turn's message once and share it from here.
const queryEmbedder = new QueryEmbeddingCache(embedder);
const versions = createVersionCache(memoryRepository, clock);
const events = new InProcessEventBus();
// Forget goes through the same Gate 3 and writer the worker uses, so the viewer is audited like any write.
const { admin } = createMemoryWrite({
  repo: memoryRepository,
  embedder,
  wantedVersion: embedVersion,
  audit,
  events,
  config: loadMemoryWriteConfig(),
  clock,
  ids,
});
// Gate 2 policies are validated here, at startup. Env tunes budgets only; rules are checked in.
const policies = loadPolicies(config);
const userPolicy = policies.user;
if (!userPolicy) throw new Error("Invalid policy: no policy for the user principal");
const sandboxes = createDockerSandboxes(config, (message) => logger.warn(message));
const approvals = new ApprovalPause(new SqliteApprovalRepository(db), audit, events, clock, ids);
// A restart loses every waiting Loop, so whatever the last process left pending is denied (ADR-0004).
await approvals.recover();
// Each server's token is read under its own scope and goes only into that server's transport.
const mcpTools = await loadMcpTools(
  mcpServers.map((server) => ({
    server,
    connect: () =>
      connectMcpClient(
        createHttpTransport(
          server.url,
          server.secret ? secrets.get(server.secret, mcpSecretScope(server.name)) : undefined,
        ),
      ),
  })),
  config.toolOutputMaxBytes,
  (message) => logger.warn(message),
);
const toolCalls = new SqliteToolCallRepository(db);
const schedules = new SqliteScheduleRepository(db);
const jobStore = new SqliteJobStore(db);
const loop = createLoop({
  schedules,
  skillManage: { skills: skillRepository, jobs: jobStore },
  clock,
  ids,
  extraTools: mcpTools,
  delegation: { toolCalls, prompts: new PromptRegistry(config.promptsDir) },
  gateway,
  sandboxes,
  audit,
  events,
  tracer,
  approvals,
  policies,
  outputMaxChars: config.toolOutputMaxBytes,
  prices: config.modelInfo,
  warn: (message) => logger.warn(message),
  metrics,
  window: windows.main,
  toolsets: {
    embedder: queryEmbedder,
    versions,
    config: loadToolsetConfig(env),
  },
});
assertContextFits(windows, soul, loop, userPolicy);
// The Session summary sits before the history; a reply that pushes Turns out of the window queues its refresh.
// The Loop matches and prices the tools; the context combines that with Skill matching.
const { context, summaryTrigger } = createContext({
  soul,
  window: windows.main,
  recall,
  memories: memoryRepository,
  versions,
  embedder: queryEmbedder,
  tracer,
  tone: affect,
  skills: { repository: skillRepository, files: skillReader, config: skillUse },
  summary: {
    summaries: new SqliteSessionSummaryRepository(db),
    tokens: loadSessionSummaryConfig().tokens,
  },
  clock,
  inputMaxChars: config.inputMaxChars,
  warn: (message) => logger.warn(message),
  tools: loop,
});
const inFlight = new InFlight();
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
  admin,
  memories: memoryRepository,
  skills: skillRepository,
  skillFiles: skillReader,
  skillsDir: config.skillsDir,
  workspaceRoot: config.workspaceRoot,
  clock,
  ids,
});
const app = createApp({
  userData,
  logger,
  metrics,
  health,
  auth: tokenAuth,
  limiter: new TokenBucketLimiter(inboundConfig.rate, clock),
  deduper: createInboundDeduper(db, clock, inboundConfig.idempotencyTtlMs),
  inFlight,
  feedback: new FeedbackRecorder({
    sessions: new SqliteSessionRepository(db),
    messages: new SqliteMessageRepository(db),
    feedback: feedbackRepository,
    affect,
    clock,
    ids,
  }),
  affect,
  admin,
  jobs: jobStore,
  skills: skillRepository,
  skillInjections: skillRepository,
  skillFiles: skillReader,
  learning: { feedback: feedbackRepository, affect: affectRepository },
  schedules,
  runs: new SqliteRunRepository(db),
  audit,
  tracer,
  sessions,
  userId: config.userId,
  clock,
  ids,
  approvals,
  loop,
  policy: userPolicy,
  toolCalls,
  context,
  ...(summaryTrigger ? { summaryTrigger } : {}),
  gates: createGates({
    audit,
    events,
    clock,
    tracer,
    inputMaxChars: config.inputMaxChars,
    metrics,
  }),
});

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch,
});

// SIGINT and SIGTERM both run these hooks in order; nothing else in the API handles signals.
const lifecycle = new Lifecycle({
  exit: (code) => process.exit(code),
  hookTimeoutMs: SHUTDOWN_HOOK_TIMEOUT_MS,
  onHookError: (name, error) =>
    logger.error("shutdown.hook_failed", { hook: name, error: safeErrorText(error) }),
});
registerApiShutdown(lifecycle, { server, inFlight, sandboxes, db });
lifecycle.listen(process);
