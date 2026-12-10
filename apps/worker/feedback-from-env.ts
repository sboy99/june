import { loadAffectConfig, loadFeedbackConfig } from "@june/config";

import type { FeedbackDeps } from "./feedback.ts";
import type { WorkerModels } from "./worker-models.ts";

/** Builds what inferred Feedback needs from the environment: the small-Tier gateway and the thresholds. */
export function feedbackFromEnv({ gateway, prompts }: WorkerModels): FeedbackDeps {
  return { gateway, prompts, config: loadFeedbackConfig(), affect: loadAffectConfig() };
}
