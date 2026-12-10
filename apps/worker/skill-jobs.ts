// Worker-only: the handlers of every Skill job. The api and cli queue these jobs but never import `@june/skills`.
import { SKILL_FORGET_JOB, SKILL_MINE_JOB, SKILL_REVIEW_JOB, SKILL_STAGE_JOB } from "@june/core";
import type {
  IAuditLog,
  IClock,
  IEventBus,
  IIdGenerator,
  SkillForgetPayload,
  SkillReviewPayload,
  SkillStagePayload,
} from "@june/core";
import type { JobHandler, JobQueue } from "@june/jobs";
import { enqueueSkillStage } from "@june/skills";
import type { JuneDb } from "@june/store";

import type { SkillMiningDeps, Skills, SkillStagingWiring } from "./skills.ts";
import { createSkillMiner, createSkillReviewer, createSkillStager } from "./skills.ts";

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
  const reviewer = createSkillReviewer(skills, clock);
  const handlers: Record<string, JobHandler> = {
    [SKILL_REVIEW_JOB]: async (job) =>
      void (await reviewer.apply(JSON.parse(job.payload) as SkillReviewPayload)),
    [SKILL_FORGET_JOB]: async (job) =>
      void (await skills.forget((JSON.parse(job.payload) as SkillForgetPayload).userId)),
  };
  if (mining) {
    const miner = createSkillMiner(mining, skills, { db, audit, events, clock });
    handlers[SKILL_MINE_JOB] = async (job, envelope) => {
      const outcomes = await miner.handle(job, envelope);
      if (!staging) return;
      for (const outcome of outcomes) {
        if (outcome.status !== "written") continue;
        const { userId } = JSON.parse(job.payload) as { userId: string };
        await enqueueSkillStage(queue, {
          userId,
          name: outcome.name,
          version: outcome.version,
          creatorGrant: staging.creatorGrant,
        });
      }
    };
  }
  if (staging) {
    const stager = createSkillStager(staging, skills, clock, ids);
    handlers[SKILL_STAGE_JOB] = async (job) => {
      const { userId, name, version, creatorGrant } = JSON.parse(job.payload) as SkillStagePayload;
      await stager.stage(userId, name, { version, creatorGrant });
    };
  }
  return handlers;
}
