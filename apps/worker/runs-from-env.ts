import { resolveWindows } from "@app/api/shared/windows.ts";
import { type Config, loadPolicies, loadRecallConfig, loadToolsetConfig } from "@june/config";
import { SoulProvider } from "@june/context";
import type { ISandboxFactory } from "@june/core";

import type { RunsDeps } from "./runs.ts";
import { log } from "./worker-log.ts";
import type { WorkerModels } from "./worker-models.ts";

/**
 * Builds what Runs need from the environment (ADR-0006). The worker composes its own Loop from the
 * same config the API reads: the checked-in Policies, Docker Sandboxes and the shared gateway.
 * MCP tools are not loaded: the scheduler Policy denies every tool it does not list.
 */
export async function runsFromEnv(
  config: Config,
  { gateway, embedder, metrics }: WorkerModels,
  sandboxes: ISandboxFactory,
): Promise<RunsDeps> {
  return {
    gateway,
    metrics,
    embedder,
    soul: await SoulProvider.load(config.soulFile, (path) => Bun.file(path).text()),
    recall: loadRecallConfig(),
    toolsets: loadToolsetConfig(),
    window: resolveWindows({ config, env: process.env, warn: (message) => log(message) }).main,
    inputMaxChars: config.inputMaxChars,
    sandboxes,
    policies: loadPolicies(config),
    outputMaxChars: config.toolOutputMaxBytes,
    prices: config.modelInfo,
    warn: (message) => log(message),
  };
}
