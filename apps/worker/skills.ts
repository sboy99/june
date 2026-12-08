// Worker-only wiring of Skills: the one place a writable Skill store is built (the api never imports `@june/skills`).
import type { ISkillRepository, ISkillStore } from "@june/core";
import { forgetSkills, GitSkillStore } from "@june/skills";
import type { JuneDb } from "@june/store";
import { SqliteSkillRepository } from "@june/store";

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
