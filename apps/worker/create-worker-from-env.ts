import { type Config, loadSkillMinerConfig } from "@june/config";
import { type IClock, type IIdGenerator, safeErrorText } from "@june/core";
import type { FileSpanExporter } from "@june/obs";
import type { JuneDb } from "@june/store";

import { createWorker } from "./create-worker.ts";
import { extractionFromEnv } from "./extraction-from-env.ts";
import { feedbackFromEnv } from "./feedback-from-env.ts";
import { reflectionFromEnv } from "./reflection-from-env.ts";
import type { RunsDeps } from "./runs.ts";
import { sessionSummaryFromEnv } from "./session-summary-from-env.ts";
import { skillStagingFromEnv } from "./skill-staging-from-env.ts";
import { createSkills } from "./skills.ts";
import { log } from "./worker-log.ts";
import type { WorkerModels } from "./worker-models.ts";
import type { Worker } from "./worker-types.ts";

export function createWorkerFromEnv(
  config: Config,
  db: JuneDb,
  exporter: FileSpanExporter,
  models: WorkerModels,
  runs: RunsDeps,
  clock: IClock,
  ids: IIdGenerator,
): Worker {
  return createWorker({
    db,
    exporter,
    clock,
    ids,
    metrics: models.metrics,
    jobLeaseMs: config.jobLeaseMs,
    lockLeaseMs: config.lockLeaseMs,
    extraction: extractionFromEnv(models),
    runs,
    skills: createSkills(db, config.skillsDir),
    skillMining: {
      gateway: models.gateway,
      prompts: models.prompts,
      config: loadSkillMinerConfig(),
    },
    skillStaging: skillStagingFromEnv(db, exporter, models, runs, clock, ids),
    reflection: reflectionFromEnv(models),
    feedback: feedbackFromEnv(models),
    sessionSummary: sessionSummaryFromEnv(models),
    onError: (message, error) => log(`${message}: ${safeErrorText(error)}`),
  });
}
