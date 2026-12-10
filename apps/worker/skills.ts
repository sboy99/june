// Worker-only wiring of Skills: the one place a writable Skill store is built (the api never imports `@june/skills`).
import { createSkillGate3 } from "@app/api/shared/gates.ts";
import type { SkillMinerConfig } from "@june/config";
import type {
  IAuditLog,
  IClock,
  IEventBus,
  IIdGenerator,
  ILoopRunner,
  IModelGateway,
  IPromptRegistry,
  ISandboxFactory,
  ISkillRepository,
  ISkillStore,
  Policy,
  ToolRule,
} from "@june/core";
import { intersectGrants } from "@june/guard";
import {
  forgetSkills,
  GitSkillStore,
  SkillDrafter,
  SkillJudge,
  SkillMiner,
  SkillReviewer,
  SkillStager,
} from "@june/skills";
import type { JuneDb } from "@june/store";
import {
  SqliteFeedbackRepository,
  SqliteMessageRepository,
  SqliteSkillRepository,
  SqliteToolCallRepository,
} from "@june/store";

export interface SkillsDeps {
  readonly repository: ISkillRepository;
  readonly store: ISkillStore;
}

export interface Skills extends SkillsDeps {
  /** The Skill part of a full forget: the user's rows and directory. Returns how many Skills were removed. */
  forget(userId: string): Promise<number>;
}

/** Builds the Skill index over `june.db` and the git-backed store at `skillsDir`. */
export function createSkills(db: JuneDb, skillsDir: string): Skills {
  return withForget({
    repository: new SqliteSkillRepository(db),
    store: new GitSkillStore(skillsDir),
  });
}

/** Adds the forget operation to given collaborators; tests pass fakes. */
export function withForget(deps: SkillsDeps): Skills {
  return {
    ...deps,
    forget: (userId) => forgetSkills({ skills: deps.repository, store: deps.store }, userId),
  };
}

/** What the worker needs to mine Skills. Optional: without it no miner Job is enqueued or run. */
export interface SkillMiningDeps {
  /** Its `small` Tier reads a Loop and drafts a Skill. */
  readonly gateway: IModelGateway;
  readonly prompts: IPromptRegistry;
  readonly config: SkillMinerConfig;
}

interface MinerCollaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: IClock;
}

/** Builds the `SkillMiner` over the real store, with Gate 3 for Skill content; the worker and the evals share it. */
export function createSkillMiner(
  deps: SkillMiningDeps,
  skills: SkillsDeps,
  { db, audit, events, clock }: MinerCollaborators,
): SkillMiner {
  return new SkillMiner({
    drafter: new SkillDrafter(deps.gateway, deps.prompts),
    messages: new SqliteMessageRepository(db),
    feedback: new SqliteFeedbackRepository(db),
    toolCalls: new SqliteToolCallRepository(db),
    skills: skills.repository,
    store: skills.store,
    gate3: createSkillGate3({ audit, events, clock }),
    config: deps.config,
    clock,
  });
}

/** What staging needs: the replay Loop (the Unattended one), the Sandboxes it replays in and the judge model. */
export interface SkillStagingDeps {
  readonly loop: ILoopRunner;
  readonly sandboxes: ISandboxFactory;
  /** Its `small` Tier judges a body for secrets and scope-widening text. */
  readonly gateway: IModelGateway;
  readonly prompts: IPromptRegistry;
  /** The `scheduler` Policy: Unattended rules and budgets. */
  readonly unattendedPolicy: Policy;
}

/** Staging deps plus the Grant the source Turns ran under (the `user` Policy's), which a Skill's ceiling must fit in. */
export interface SkillStagingWiring extends SkillStagingDeps {
  readonly creatorGrant: readonly ToolRule[];
}

/** Builds the `SkillReviewer`, which applies a person's promote, reject or rollback; worker only. */
export function createSkillReviewer(skills: SkillsDeps, clock: IClock): SkillReviewer {
  return new SkillReviewer({ skills: skills.repository, store: skills.store, clock });
}

/** Builds the `SkillStager` over the real store; the worker and the evals share it. */
export function createSkillStager(
  deps: SkillStagingDeps,
  skills: SkillsDeps,
  clock: IClock,
  ids: IIdGenerator,
): SkillStager {
  return new SkillStager({
    skills: skills.repository,
    store: skills.store,
    loop: deps.loop,
    sandboxes: deps.sandboxes,
    judge: new SkillJudge(deps.gateway, deps.prompts),
    unattendedPolicy: deps.unattendedPolicy,
    intersectGrants,
    clock,
    ids,
    prompts: deps.prompts,
  });
}
