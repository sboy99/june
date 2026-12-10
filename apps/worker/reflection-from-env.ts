import { loadAffectConfig, loadMemoryWriteConfig, loadReflectionConfig } from "@june/config";

import type { ReflectionDeps } from "./reflection.ts";
import type { WorkerModels } from "./worker-models.ts";

/** Builds what Reflection needs from the environment: the small-Tier gateway and the embedder. */
export function reflectionFromEnv({
  gateway,
  prompts,
  embedder,
  embedVersion,
}: WorkerModels): ReflectionDeps {
  return {
    gateway,
    prompts,
    embedder,
    wantedVersion: embedVersion,
    writeConfig: loadMemoryWriteConfig(),
    config: loadReflectionConfig(),
    rapportDelta: loadAffectConfig().rapportDelta,
  };
}
