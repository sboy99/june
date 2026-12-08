// Worker-only wiring of Skills: the one place a writable Skill store is built (the api never imports `@june/skills`).
import { createSkillGate3 } from "@app/api/shared/gates.ts";
import type { SkillMinerConfig } from "@june/config";
import type { IAuditLog, IEventBus, IModelGateway, ISkillRepository, ISkillStore } from "@june/core";
import { forgetSkills, GitSkillStore, SkillDrafter, SkillMiner } from "@june/skills";
import type { JuneDb } from "@june/store";
import { SqliteFeedbackRepository, SqliteMessageRepository, SqliteSkillRepository, SqliteToolCallRepository } from "@june/store";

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
  return withForget({ repository: new SqliteSkillRepository(db), store: new GitSkillStore(skillsDir) });
}

/** Adds the forget operation to given collaborators; tests pass fakes. */
export function withForget(deps: SkillsDeps): Skills {
  return { ...deps, forget: (userId) => forgetSkills({ skills: deps.repository, store: deps.store }, userId) };
}

/** What the worker needs to mine Skills. Optional: without it no miner Job is enqueued or run. */
export interface SkillMiningDeps {
  /** Its `small` Tier reads a Loop and drafts a Skill. */
  readonly gateway: IModelGateway;
  readonly config: SkillMinerConfig;
}

interface MinerCollaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: () => number;
}

/** Builds the `SkillMiner` over the real store, with Gate 3 for Skill content; the worker and the evals share it. */
export function createSkillMiner(deps: SkillMiningDeps, skills: SkillsDeps, { db, audit, events, clock }: MinerCollaborators): SkillMiner {
  return new SkillMiner({
    drafter: new SkillDrafter(deps.gateway),
    messages: new SqliteMessageRepository(db),
    feedback: new SqliteFeedbackRepository(db),
    toolCalls: new SqliteToolCallRepository(db),
    skills: skills.repository,
    store: skills.store,
    gate3: createSkillGate3({ audit, events }),
    config: deps.config,
    clock,
  });
}
