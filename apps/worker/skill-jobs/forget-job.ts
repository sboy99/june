import type { JobRecord, SkillForgetPayload } from "@june/core";

import type { Skills } from "../skills.ts";

/** `skills.forget`: the Skill part of a full forget. */
export class SkillForgetJob {
  public constructor(private readonly skills: Pick<Skills, "forget">) {}

  public async handle(job: JobRecord): Promise<void> {
    await this.skills.forget((JSON.parse(job.payload) as SkillForgetPayload).userId);
  }
}
