import type {
  IClock,
  IIdGenerator,
  ILoopRunner,
  IPromptRegistry,
  ISandboxFactory,
  ISkillRepository,
  ISkillStore,
  Policy,
  SkillReplayReport,
  ToolRule,
} from "@june/core";

import type { SkillJudge } from "../skill-judge.ts";

export interface SkillStagerDeps {
  readonly skills: ISkillRepository;
  readonly store: Pick<ISkillStore, "read">;
  /** The Loop that runs each replay; its Gate 2 sees the narrowed Grant of the Policy it is given. */
  readonly loop: ILoopRunner;
  /** One Sandbox per replay run. It mounts only that run's workspace, never `.june/skills` or `june.db`. */
  readonly sandboxes: ISandboxFactory;
  readonly judge: Pick<SkillJudge, "check">;
  /** The `scheduler` Policy: the Unattended rules and budgets every replay runs under. */
  readonly unattendedPolicy: Policy;
  /** `intersectGrants` from `src/guard`; injected because a module imports only core. */
  readonly intersectGrants: (a: readonly ToolRule[], b: readonly ToolRule[]) => readonly ToolRule[];
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Holds the `skill-replay` prompt. */
  readonly prompts: IPromptRegistry;
}

export interface StageRequest {
  /** The Version to stage, as the `skills.stage` job names it. */
  readonly version: number;
  /** The Grant the Skill's source Turns ran under. The Skill's Tool ceiling must fit inside it. */
  readonly creatorGrant: readonly ToolRule[];
}

/** What staging did with the Version it was asked to stage. Only `staged` changes the Skill's status. */
export type StageOutcome =
  | { readonly status: "staged"; readonly version: number; readonly report: SkillReplayReport }
  | {
      readonly status: "not_staged";
      readonly version: number;
      readonly reason: string;
      readonly report: SkillReplayReport;
    }
  | {
      readonly status: "rejected";
      readonly version: number;
      readonly reason: string;
      readonly report?: SkillReplayReport;
    }
  | { readonly status: "not_found" };
