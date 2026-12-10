import type { JobRecord, SkillReviewPayload } from "@june/core";
import type { SkillReviewer } from "@june/skills";

/** `skills.review`: applies a person's promote, reject or rollback. */
export class SkillReviewJob {
  public constructor(private readonly reviewer: Pick<SkillReviewer, "apply">) {}

  public async handle(job: JobRecord): Promise<void> {
    await this.reviewer.apply(JSON.parse(job.payload) as SkillReviewPayload);
  }
}
