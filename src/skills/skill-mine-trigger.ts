import { SKILL_MINE_JOB, skillMineJobId } from "@june/core";
import type { JobRecord, ReflectionPayload, SkillMinePayload } from "@june/core";

/** Attempts for a miner job; a failed model call retries with backoff. */
const SKILL_MINE_MAX_ATTEMPTS = 3;

/** The slice of `JobQueue` the trigger uses. */
export interface SkillMineJobs {
  get(id: string): Promise<JobRecord | null>;
  enqueue(
    kind: string,
    options?: { id?: string; payload?: unknown; maxAttempts?: number },
  ): Promise<unknown>;
}

/** `enqueued`: a new job. `queued`: that Reflection already has one. */
export type SkillMineTriggerOutcome = "enqueued" | "queued";

/**
 * Called once a `reflection.run` job has finished: queues the miner over the Window that
 * Reflection read. The id derives from the Reflection job's id, so a retried or repeated
 * Reflection never queues a second miner. Reflection's own output is not passed on.
 */
export async function enqueueSkillMine(
  jobs: SkillMineJobs,
  reflectionJob: JobRecord,
): Promise<SkillMineTriggerOutcome> {
  const id = skillMineJobId(reflectionJob.id);
  if (await jobs.get(id)) return "queued";
  const window = JSON.parse(reflectionJob.payload) as ReflectionPayload;
  const payload: SkillMinePayload = {
    userId: window.userId,
    turnIds: window.turnIds,
    since: window.since,
  };
  await jobs.enqueue(SKILL_MINE_JOB, { id, payload, maxAttempts: SKILL_MINE_MAX_ATTEMPTS });
  return "enqueued";
}
