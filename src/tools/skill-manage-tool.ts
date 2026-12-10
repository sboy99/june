import { isUnattended, planReview, SKILL_REVIEW_JOB } from "@june/core";
import type {
  Envelope,
  IClock,
  IIdGenerator,
  IJobStore,
  ISkillRepository,
  SkillReviewPayload,
  ToolRisk,
} from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { ToolError } from "./tool-error.ts";
import { TOOLSET } from "./toolsets.ts";

const REVIEW_MAX_ATTEMPTS = 3;

/** There is no `promote` here: promotion stays with the person, in the CLI and HTTP (rule 6, ADR-0008). */
const schema = z.object({
  action: z.enum(["list", "show", "rollback", "deactivate"]),
  name: z
    .string()
    .min(1)
    .optional()
    .describe("show, rollback, deactivate: the Skill name from list."),
  version: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("rollback: the Version to restore. Default: the one before the active Version."),
});
type SkillManageArgs = z.infer<typeof schema>;

export interface SkillManageDeps {
  /** Read-only index of Skills. Writes go through the worker `skills.review` job, never from here. */
  readonly skills: Pick<ISkillRepository, "find" | "listByUser" | "listVersions">;
  readonly jobs: Pick<IJobStore, "insert">;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/**
 * Lists and shows the user's Skills, and queues a rollback or deactivation for the worker. High
 * risk, so `ask` for the user Principal; an Unattended Principal is refused here as well as by its
 * Policy. Every read and queued job is scoped to the calling user (rule 1).
 */
export class SkillManageTool extends BaseTool<SkillManageArgs> {
  readonly name = "skill_manage";
  readonly description =
    "Manage your Skills. action=list shows them; show (name) gives status, Versions and tool ceiling; rollback (name, optional version) restores an earlier Version; deactivate (name) stops an active Skill being used. It cannot promote.";
  readonly risk: ToolRisk = "high";
  readonly toolset = TOOLSET.skills;
  protected readonly schema = schema;

  constructor(private readonly deps: SkillManageDeps) {
    super();
  }

  protected async run(args: SkillManageArgs, envelope: Envelope): Promise<string> {
    if (isUnattended(envelope.principal))
      throw new ToolError("skill_manage is not available to an unattended run.");
    if (args.action === "list") return this.list(envelope.userId);
    if (args.name === undefined) throw new ToolError(`${args.action} needs name.`);
    if (args.action === "show") return this.show(envelope.userId, args.name);
    return this.review(envelope.userId, args.name, args.action, args.version);
  }

  private async list(userId: string): Promise<string> {
    const skills = await this.deps.skills.listByUser(userId);
    if (skills.length === 0) return "No Skills.";
    return skills
      .map((s) => `${s.name} | ${s.status} | active version ${s.activeVersion ?? "none"}`)
      .join("\n");
  }

  private async show(userId: string, name: string): Promise<string> {
    const skill = await this.deps.skills.find(userId, name);
    if (!skill) throw new ToolError(`No Skill named ${name}.`);
    const versions = await this.deps.skills.listVersions(userId, name);
    const lines = versions.map(
      (v) =>
        `v${v.version} | eval ${v.evalScore ?? "none"} | tools ${v.toolCeiling.join(", ") || "none"} | ${v.createdAt}`,
    );
    return [
      `${skill.name} | ${skill.status} | active version ${skill.activeVersion ?? "none"}`,
      ...lines,
    ].join("\n");
  }

  private async review(
    userId: string,
    name: string,
    action: "rollback" | "deactivate",
    version?: number,
  ): Promise<string> {
    const skill = await this.deps.skills.find(userId, name);
    if (!skill) throw new ToolError(`No Skill named ${name}.`);
    const plan = planReview(
      action,
      skill,
      await this.deps.skills.listVersions(userId, name),
      version,
    );
    if (!plan.ok) throw new ToolError(`Cannot ${action} ${name}: ${plan.reason}.`);
    const payload: SkillReviewPayload = {
      userId,
      name,
      action,
      ...(version === undefined ? {} : { version }),
    };
    const now = this.deps.clock.now().getTime();
    await this.deps.jobs.insert({
      id: this.deps.ids.next(),
      kind: SKILL_REVIEW_JOB,
      payload: JSON.stringify(payload),
      maxAttempts: REVIEW_MAX_ATTEMPTS,
      runAt: now,
      now,
    });
    return `Queued ${action} of ${name}; the worker applies it shortly.`;
  }
}
