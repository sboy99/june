import { ApprovalPause } from "@june/approvals";
import {
  type Config,
  type Env,
  loadMcpServersFile,
  loadPolicies,
  loadRecallConfig,
  loadSessionSummaryConfig,
  loadSkillUseConfig,
  loadToolsetConfig,
  mcpSecretScope,
  type SecretStore,
} from "@june/config";
import type { SoulProvider } from "@june/context";
import type { IModelGateway } from "@june/core";
import { connectMcpClient, createHttpTransport } from "@june/mcp";
import { PromptRegistry } from "@june/prompts";
import {
  SqliteApprovalRepository,
  SqliteJobStore,
  SqliteScheduleRepository,
  SqliteSessionSummaryRepository,
  SqliteToolCallRepository,
} from "@june/store";
import { loadMcpTools } from "@june/tools";

import { createContext } from "../shared/context.ts";
import { createLoop } from "../shared/loop.ts";
import { createDockerSandboxes } from "../shared/sandboxes.ts";
import { assertContextFits, resolveWindows } from "../shared/windows.ts";
import type { Learning } from "./learning.ts";
import type { Platform } from "./platform.ts";

export type McpServers = Awaited<ReturnType<typeof loadMcpServersFile>>;

export interface AgentDeps {
  readonly config: Config;
  readonly env: Env;
  readonly secrets: SecretStore;
  readonly mcpServers: McpServers;
  readonly soul: SoulProvider;
  readonly platform: Platform;
  readonly learning: Learning;
  readonly gateway: IModelGateway;
}

/** The Loop and everything a Turn runs on: Policy, Sandboxes, Approvals, MCP tools and the Context builder. */
export async function createAgent(deps: AgentDeps) {
  const { config, env, secrets, mcpServers, soul, platform, learning, gateway } = deps;
  const { db, clock, ids, tracer, metrics, logger, audit, events } = platform;
  // Each Tier's window and output reserve; a window too small for the Soul and pinned tools fails startup below.
  const windows = resolveWindows({ config, env, warn: (message) => logger.warn(message) });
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
    skillManage: { skills: learning.skillRepository, jobs: jobStore },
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
      embedder: learning.queryEmbedder,
      versions: learning.versions,
      config: loadToolsetConfig(env),
    },
  });
  assertContextFits(windows, soul, loop, userPolicy);
  // The Session summary sits before the history; a reply that pushes Turns out of the window queues its refresh.
  // The Loop matches and prices the tools; the context combines that with Skill matching.
  // Weights that do not sum to 1 fail startup in validateStartup.
  const { context, summaryTrigger } = createContext({
    soul,
    window: windows.main,
    recall: loadRecallConfig(env),
    memories: learning.memoryRepository,
    versions: learning.versions,
    embedder: learning.queryEmbedder,
    tracer,
    tone: learning.affect,
    skills: {
      repository: learning.skillRepository,
      files: learning.skillReader,
      config: loadSkillUseConfig(env),
    },
    summary: {
      summaries: new SqliteSessionSummaryRepository(db),
      tokens: loadSessionSummaryConfig().tokens,
    },
    clock,
    inputMaxChars: config.inputMaxChars,
    warn: (message) => logger.warn(message),
    tools: loop,
  });
  return {
    sandboxes,
    approvals,
    userPolicy,
    toolCalls,
    schedules,
    jobStore,
    loop,
    context,
    summaryTrigger,
  };
}

export type Agent = Awaited<ReturnType<typeof createAgent>>;
