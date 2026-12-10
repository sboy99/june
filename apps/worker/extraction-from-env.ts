import { loadMemoryWriteConfig, loadRecallConfig } from "@june/config";

import type { ExtractionDeps } from "./extraction.ts";
import type { WorkerModels } from "./worker-models.ts";

/** Builds what Extraction needs from the environment: the small-Tier gateway and the embedder. */
export function extractionFromEnv({
  gateway,
  prompts,
  embedder,
  embedVersion,
}: WorkerModels): ExtractionDeps {
  return {
    gateway,
    prompts,
    embedder,
    wantedVersion: embedVersion,
    writeConfig: loadMemoryWriteConfig(),
    recall: loadRecallConfig(),
  };
}
