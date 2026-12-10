import { loadSessionSummaryConfig } from "@june/config";

import type { SessionSummaryDeps } from "./session-summary.ts";
import type { WorkerModels } from "./worker-models.ts";

/** Builds what Session summaries need from the environment: the small-Tier gateway and the cap. */
export function sessionSummaryFromEnv({ gateway, prompts }: WorkerModels): SessionSummaryDeps {
  return { gateway, prompts, summaryTokens: loadSessionSummaryConfig().tokens };
}
