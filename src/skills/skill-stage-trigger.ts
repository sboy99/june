import { SKILL_STAGE_JOB, skillStageJobId } from "@june/core";
import type { SkillStagePayload } from "@june/core";

import type { SkillMineJobs } from "./skill-mine-trigger.ts";

/** Attempts for a staging job; a failed model call retries with backoff. */
const SKILL_STAGE_MAX_ATTEMPTS = 3;

/**
 * Queues staging of one mined Version. The id derives from the Version, so a retried miner never
 * queues it twice. Returns false when that Version already has a job.
 */
export async function enqueueSkillStage(
  jobs: SkillMineJobs,
  payload: SkillStagePayload,
): Promise<boolean> {
  const id = skillStageJobId(payload.userId, payload.name, payload.version);
  if (await jobs.get(id)) return false;
  await jobs.enqueue(SKILL_STAGE_JOB, { id, payload, maxAttempts: SKILL_STAGE_MAX_ATTEMPTS });
  return true;
}
