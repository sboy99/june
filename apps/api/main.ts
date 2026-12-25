// API composition root: validates startup, then wires one subsystem per file (platform, learning, agent, app).
import {
  assertSecretsReadable,
  DEFAULT_SECRET_SCOPES,
  loadConfig,
  loadMcpServersFile,
  mcpSecretScope,
  secretScopesWithMcp,
} from "@june/config";
import { SoulProvider } from "@june/context";
import { safeErrorText } from "@june/core";
import { Lifecycle } from "@june/lifecycle";

import { createAgent } from "./agent.ts";
import { createApp } from "./app.ts";
import { createLearning } from "./learning.ts";
import { createPlatform } from "./platform.ts";
import { createModels, loadFakeModelScript } from "./shared/models.ts";
import { registerApiShutdown } from "./shared/shutdown.ts";
import { createSecretStore, validateStartupWithDefaults } from "./shared/startup.ts";

const SHUTDOWN_HOOK_TIMEOUT_MS = 40_000;

const env = process.env;
// Every bad variable, unreadable resource and out-of-scope secret is reported at once, before anything starts.
await validateStartupWithDefaults(env);
const config = loadConfig(env);
const mcpServers = config.mcpServersFile ? await loadMcpServersFile(config.mcpServersFile) : [];
const secrets = createSecretStore(env, secretScopesWithMcp(mcpServers, DEFAULT_SECRET_SCOPES));
assertSecretsReadable(
  secrets,
  mcpServers.flatMap(({ name, secret }) =>
    secret ? [{ name: secret, scope: mcpSecretScope(name) }] : [],
  ),
);
const soul = await SoulProvider.load(config.soulFile, (path) => Bun.file(path).text());
const platform = await createPlatform(config);
const { db, clock, tracer, metrics, logger, audit } = platform;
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
  // The web app's contract suite scripts the model to make Tool calls.
  ...(config.fakeModel && env.JUNE_FAKE_MODEL_SCRIPT
    ? { fakeScript: await loadFakeModelScript(env.JUNE_FAKE_MODEL_SCRIPT) }
    : {}),
});
const learning = createLearning({ config, platform, embedder, embedVersion });
const agent = await createAgent({
  config,
  env,
  secrets,
  mcpServers,
  soul,
  platform,
  learning,
  gateway,
});
const { app, inFlight, eventStreams } = await createApp({
  config,
  env,
  platform,
  learning,
  agent,
  gateway,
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
registerApiShutdown(lifecycle, {
  server,
  eventStreams,
  inFlight,
  sandboxes: agent.sandboxes,
  db,
});
lifecycle.listen(process);
