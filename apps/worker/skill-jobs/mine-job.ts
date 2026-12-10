import type { Envelope, JobRecord, ToolRule } from "@june/core";
import type { JobQueue } from "@june/jobs";
import { enqueueSkillStage, type SkillMiner } from "@june/skills";

export interface SkillMineFollowUp {
  readonly queue: JobQueue;
  /** Set when staging is on: the Grant the source Turns ran under, carried onto each stage job. */
  readonly creatorGrant?: readonly ToolRule[];
}

/** `skills.mine`: drafts Skills from a Window, then queues staging for each Version written (when staging is on). */
export class SkillMineJob {
  public constructor(
    private readonly miner: Pick<SkillMiner, "handle">,
    private readonly followUp: SkillMineFollowUp,
  ) {}

  public async handle(job: JobRecord, envelope: Envelope): Promise<void> {
    const outcomes = await this.miner.handle(job, envelope);
    const { queue, creatorGrant } = this.followUp;
    if (!creatorGrant) return;
    for (const outcome of outcomes) {
      if (outcome.status !== "written") continue;
      const { userId } = JSON.parse(job.payload) as { userId: string };
      await enqueueSkillStage(queue, {
        userId,
        name: outcome.name,
        version: outcome.version,
        creatorGrant,
      });
    }
  }
}
