import type { JobRecord, SkillStagePayload } from "@june/core";
import type { SkillStager } from "@june/skills";

/** `skills.stage`: replays a Skill Version's tests before it can be promoted. */
export class SkillStageJob {
  public constructor(private readonly stager: Pick<SkillStager, "stage">) {}

  public async handle(job: JobRecord): Promise<void> {
    const { userId, name, version, creatorGrant } = JSON.parse(job.payload) as SkillStagePayload;
    await this.stager.stage(userId, name, { version, creatorGrant });
  }
}
