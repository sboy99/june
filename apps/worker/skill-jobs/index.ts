// Worker-only: the handlers of every Skill job. The api and cli queue these jobs but never import `@june/skills`.
import { SKILL_FORGET_JOB, SKILL_MINE_JOB, SKILL_REVIEW_JOB, SKILL_STAGE_JOB } from "@june/core";
import type { IAuditLog, IClock, IEventBus, IIdGenerator } from "@june/core";
import type { JobHandler, JobQueue } from "@june/jobs";
import type { JuneDb } from "@june/store";

import type { SkillMiningDeps, Skills, SkillStagingWiring } from "../skills.ts";
import { createSkillMiner, createSkillReviewer, createSkillStager } from "../skills.ts";
import { SkillForgetJob } from "./forget-job.ts";
import { SkillMineJob } from "./mine-job.ts";
import { SkillReviewJob } from "./review-job.ts";
import { SkillStageJob } from "./stage-job.ts";

export { SkillForgetJob, SkillMineJob, SkillReviewJob, SkillStageJob };

export interface SkillJobsDeps {
  readonly skills: Skills;
  /** Turns on `skills.mine`. */
  readonly mining?: SkillMiningDeps;
  /** Turns on `skills.stage`, and makes the miner queue it for each Version it writes. */
  readonly staging?: SkillStagingWiring;
}

interface SkillJobsParts {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly queue: JobQueue;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/**
 * `skills.review` and `skills.forget` always run (a person's decision and a forget must not wait on a model);
 * `skills.mine` needs `mining` and `skills.stage` needs `staging`.
 */
export function createSkillHandlers(
  { skills, mining, staging }: SkillJobsDeps,
  { db, audit, events, queue, clock, ids }: SkillJobsParts,
): Readonly<Record<string, JobHandler>> {
  const review = new SkillReviewJob(createSkillReviewer(skills, clock));
  const forget = new SkillForgetJob(skills);
  const handlers: Record<string, JobHandler> = {
    [SKILL_REVIEW_JOB]: (job) => review.handle(job),
    [SKILL_FORGET_JOB]: (job) => forget.handle(job),
  };
  if (mining) {
    const miner = createSkillMiner(mining, skills, { db, audit, events, clock });
    const mine = new SkillMineJob(miner, {
      queue,
      ...(staging ? { creatorGrant: staging.creatorGrant } : {}),
    });
    handlers[SKILL_MINE_JOB] = (job, envelope) => mine.handle(job, envelope);
  }
  if (staging) {
    const stage = new SkillStageJob(createSkillStager(staging, skills, clock, ids));
    handlers[SKILL_STAGE_JOB] = (job) => stage.handle(job);
  }
  return handlers;
}
