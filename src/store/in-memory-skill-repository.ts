import type {
  ISkillInjectionRepository,
  ISkillRepository,
  Skill,
  SkillInjection,
  SkillReplayReport,
  SkillVersion,
} from "@june/core";

/** In-memory fake of the Skill repository, for unit tests and hard Evals. */
export class InMemorySkillRepository implements ISkillRepository, ISkillInjectionRepository {
  private skills: readonly Skill[] = [];
  private versions: readonly SkillVersion[] = [];
  private injections: readonly SkillInjection[] = [];

  public async save(skill: Skill): Promise<void> {
    if (!skill.userId) throw new Error("skill needs a user_id");
    const others = this.skills.filter((s) => !(s.userId === skill.userId && s.name === skill.name));
    this.skills = [...others, skill];
  }

  public async find(userId: string, name: string): Promise<Skill | null> {
    return this.skills.find((s) => s.userId === userId && s.name === name) ?? null;
  }

  public async listByUser(userId: string): Promise<readonly Skill[]> {
    return this.skills
      .filter((s) => s.userId === userId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  public async addVersion(version: SkillVersion): Promise<void> {
    if (!version.userId) throw new Error("skill version needs a user_id");
    const taken = this.versions.some(
      (v) =>
        v.userId === version.userId &&
        v.skillName === version.skillName &&
        v.version === version.version,
    );
    if (taken) throw new Error(`skill ${version.skillName} already has version ${version.version}`);
    this.versions = [...this.versions, { ...version, promotedAt: version.promotedAt ?? null }];
  }

  public async recordReplay(
    userId: string,
    name: string,
    version: number,
    evalScore: number,
    replay: SkillReplayReport,
  ): Promise<void> {
    const known = this.versions.some(
      (v) => v.userId === userId && v.skillName === name && v.version === version,
    );
    if (!known) throw new Error(`skill ${name} has no version ${version}`);
    this.versions = this.versions.map((v) =>
      v.userId === userId && v.skillName === name && v.version === version
        ? { ...v, evalScore, replay }
        : v,
    );
  }

  public async markPromoted(
    userId: string,
    name: string,
    version: number,
    promotedAt: string,
  ): Promise<void> {
    const known = this.versions.some(
      (v) => v.userId === userId && v.skillName === name && v.version === version,
    );
    if (!known) throw new Error(`skill ${name} has no version ${version}`);
    this.versions = this.versions.map((v) =>
      v.userId === userId && v.skillName === name && v.version === version
        ? { ...v, promotedAt }
        : v,
    );
  }

  public async listVersions(userId: string, name: string): Promise<readonly SkillVersion[]> {
    return this.versions
      .filter((v) => v.userId === userId && v.skillName === name)
      .toSorted((a, b) => a.version - b.version);
  }

  public async deleteByUser(userId: string): Promise<number> {
    const removed = this.skills.filter((s) => s.userId === userId).length;
    this.skills = this.skills.filter((s) => s.userId !== userId);
    this.versions = this.versions.filter((v) => v.userId !== userId);
    this.injections = this.injections.filter((i) => i.userId !== userId);
    return removed;
  }

  public async record(injection: SkillInjection): Promise<void> {
    if (!injection.userId) throw new Error("skill injection needs a user_id");
    this.injections = [...this.injections, injection];
  }

  public async listByTurn(userId: string, turnId: string): Promise<readonly SkillInjection[]> {
    return this.injections.filter((i) => i.userId === userId && i.turnId === turnId);
  }
}
