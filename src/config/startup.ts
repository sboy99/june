import { access, constants } from "node:fs/promises";
import { dirname } from "node:path";

import { ConfigError } from "@june/errors";

import { loadAffectConfig } from "./affect-config.ts";
import { type Config, type Env, loadConfig } from "./config.ts";
import { loadEmbedConfig } from "./embed-config.ts";
import { loadFeedbackConfig } from "./feedback-config.ts";
import { loadGatewayResilienceConfig } from "./gateway-resilience-config.ts";
import { loadInboundConfig } from "./inbound-config.ts";
import { loadLlmConfig } from "./llm-config.ts";
import { loadMemoryWriteConfig } from "./memory-write-config.ts";
import { loadRecallConfig } from "./recall-config.ts";
import { loadReflectionConfig } from "./reflection-config.ts";
import { EMBED_SCOPE, MODEL_SCOPE, type SecretStore } from "./secret-store.ts";
import { loadSessionSummaryConfig } from "./session-summary-config.ts";
import { loadSkillLifecycleConfig } from "./skill-lifecycle-config.ts";
import { loadSkillMinerConfig } from "./skill-miner-config.ts";
import { loadSkillUseConfig } from "./skill-use-config.ts";
import { loadToolsetConfig } from "./toolset-config.ts";
import { loadWindowConfig } from "./window-config.ts";

const IN_MEMORY_DB = ":memory:";
const DOCKER_COMMAND = "docker";

/** What startup asks of the machine: files, directories and commands. Injected so tests need no disk. */
export interface StartupProbes {
  isReadable(path: string): Promise<boolean>;
  /** True when a file could be created at `path`: its nearest existing ancestor directory is writable. */
  isWritableDir(path: string): Promise<boolean>;
  commandExists(name: string): boolean;
}

/** A secret and the tool scope that reads it. */
export interface SecretRead {
  readonly name: string;
  readonly scope: string;
}

export interface StartupInput {
  readonly env: Env;
  readonly secrets: SecretStore;
  readonly probes: StartupProbes;
  /** Secrets beyond the model and embed keys, e.g. one per MCP server. */
  readonly extraSecretReads?: readonly SecretRead[];
}

async function nearestExistingDir(path: string): Promise<string> {
  let candidate = dirname(path);
  for (;;) {
    const exists = await access(candidate).then(
      () => true,
      () => false,
    );
    const parent = dirname(candidate);
    if (exists || parent === candidate) return candidate;
    candidate = parent;
  }
}

export const systemProbes: StartupProbes = {
  isReadable: (path) =>
    access(path, constants.R_OK).then(
      () => true,
      () => false,
    ),
  isWritableDir: async (path) =>
    access(await nearestExistingDir(path), constants.W_OK).then(
      () => true,
      () => false,
    ),
  commandExists: (name) => Bun.which(name) !== null,
};

type Loader = (env: Env) => unknown;

/** Every config loader, so one pass reports every bad variable. The model loaders only run with a real model. */
const ENV_LOADERS: readonly Loader[] = [
  loadConfig,
  loadRecallConfig,
  loadMemoryWriteConfig,
  loadAffectConfig,
  loadFeedbackConfig,
  loadGatewayResilienceConfig,
  loadInboundConfig,
  loadReflectionConfig,
  loadSkillMinerConfig,
  loadSkillLifecycleConfig,
  loadSkillUseConfig,
  loadSessionSummaryConfig,
  loadWindowConfig,
  loadToolsetConfig,
];
const MODEL_LOADERS: readonly Loader[] = [loadLlmConfig, loadEmbedConfig];

/** The names a loader found bad; any other failure is not a config problem and propagates. */
function badVariables(load: Loader, env: Env): readonly string[] {
  try {
    load(env);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.variables;
    throw error;
  }
}

function secretReads(env: Env, extra: readonly SecretRead[]): readonly SecretRead[] {
  const embedKey = env.JUNE_EMBED_API_KEY ? "JUNE_EMBED_API_KEY" : "JUNE_LLM_API_KEY";
  return [
    { name: "JUNE_LLM_API_KEY", scope: MODEL_SCOPE },
    { name: embedKey, scope: EMBED_SCOPE },
    ...extra,
  ];
}

function unreadableSecrets(secrets: SecretStore, reads: readonly SecretRead[]): readonly string[] {
  return reads.filter(({ name, scope }) => !canRead(secrets, name, scope)).map(({ name }) => name);
}

function canRead(secrets: SecretStore, name: string, scope: string): boolean {
  try {
    secrets.get(name, scope);
    return true;
  } catch {
    return false;
  }
}

async function badResources(config: Config, probes: StartupProbes): Promise<readonly string[]> {
  const bad: string[] = [];
  if (!(await probes.isReadable(config.soulFile))) bad.push("JUNE_SOUL_FILE");
  if (config.dbPath !== IN_MEMORY_DB && !(await probes.isWritableDir(config.dbPath)))
    bad.push("JUNE_DB_PATH");
  // Tools run in Docker Sandboxes; with the fake model no Tool ever runs.
  if (!config.fakeModel && !probes.commandExists(DOCKER_COMMAND)) bad.push(DOCKER_COMMAND);
  return bad;
}

/** Throws one ConfigError naming every secret in `reads` that `secrets` will not hand out under its scope. */
export function assertSecretsReadable(secrets: SecretStore, reads: readonly SecretRead[]): void {
  const variables = unreadableSecrets(secrets, reads);
  if (variables.length === 0) return;
  throw new ConfigError(`Invalid configuration: ${variables.join(", ")}`, { variables });
}

/**
 * Checks everything startup depends on and throws one `ConfigError` naming every bad variable:
 * env values, derived resources (Soul file, database directory, sandbox runtime) and `SecretStore` scopes.
 * Never echoes a value.
 */
export async function validateStartup({
  env,
  secrets,
  probes,
  extraSecretReads = [],
}: StartupInput): Promise<void> {
  const fakeModel = env.JUNE_FAKE_MODEL === "1";
  const loaders = fakeModel ? ENV_LOADERS : [...ENV_LOADERS, ...MODEL_LOADERS];
  const bad = new Set(loaders.flatMap((load) => badVariables(load, env)));
  const reads = fakeModel ? extraSecretReads : secretReads(env, extraSecretReads);
  for (const name of unreadableSecrets(secrets, reads)) bad.add(name);
  // Derived resources need a parsed Config; if the base config is bad they are not checked.
  if (badVariables(loadConfig, env).length === 0) {
    for (const name of await badResources(loadConfig(env), probes)) bad.add(name);
  }
  if (bad.size === 0) return;
  const variables = [...bad];
  throw new ConfigError(`Invalid configuration: ${variables.join(", ")}`, { variables });
}
