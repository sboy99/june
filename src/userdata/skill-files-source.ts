import type { ISkillRepository, ISkillStore, IUserDataSource } from "@june/core";

import { removeUserDirectory } from "./user-directory.ts";

export interface SkillFilesSourceDeps {
  /** The skills git repo's working tree: `<home>/skills`, one directory per user. */
  readonly skillsDir: string;
  readonly skills: Pick<ISkillRepository, "listByUser">;
  /** Read only: the api never holds the writer of the skills repo. */
  readonly files: Pick<ISkillStore, "read">;
}

/**
 * A user's Skill files. They live in the skills git repo, not in `june.db`, so this source claims no
 * table. Delete removes the working directory; it does not rewrite git history (see `deploy/`).
 */
export class SkillFilesSource implements IUserDataSource {
  readonly name = "skill_files";
  readonly tables: readonly string[] = [];

  constructor(private readonly deps: SkillFilesSourceDeps) {}

  public async export(userId: string): Promise<{ skill_files: Record<string, unknown> }> {
    const skills = await this.deps.skills.listByUser(userId);
    const entries = await Promise.all(
      skills.map(async ({ name }) => [name, await this.deps.files.read(userId, name)] as const),
    );
    return { skill_files: Object.fromEntries(entries) };
  }

  public async delete(userId: string): Promise<number> {
    return removeUserDirectory(this.deps.skillsDir, userId);
  }
}
