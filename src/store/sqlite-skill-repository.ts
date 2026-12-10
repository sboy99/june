import type {
  ISkillInjectionRepository,
  ISkillRepository,
  Skill,
  SkillInjection,
  SkillReplayReport,
  SkillVersion,
} from "@june/core";
import { and, eq, sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";
import { skillInjections, skills, skillVersions } from "./schema.ts";

export class SqliteSkillRepository implements ISkillRepository, ISkillInjectionRepository {
  constructor(private readonly db: JuneDb) {}

  public async save(skill: Skill): Promise<void> {
    const { userId: _userId, name: _name, createdAt: _createdAt, ...changes } = skill;
    this.db.orm
      .insert(skills)
      .values(skill)
      .onConflictDoUpdate({ target: [skills.userId, skills.name], set: changes })
      .run();
  }

  public async find(userId: string, name: string): Promise<Skill | null> {
    return (
      this.db.orm
        .select()
        .from(skills)
        .where(and(eq(skills.userId, userId), eq(skills.name, name)))
        .get() ?? null
    );
  }

  public async listByUser(userId: string): Promise<readonly Skill[]> {
    return this.db.orm
      .select()
      .from(skills)
      .where(eq(skills.userId, userId))
      .orderBy(skills.createdAt, sql`rowid`)
      .all();
  }

  public async addVersion(version: SkillVersion): Promise<void> {
    this.db.orm
      .insert(skillVersions)
      .values({ ...version, toolCeiling: [...version.toolCeiling] })
      .run();
  }

  public async recordReplay(
    userId: string,
    name: string,
    version: number,
    evalScore: number,
    replay: SkillReplayReport,
  ): Promise<void> {
    const updated = this.db.orm
      .update(skillVersions)
      .set({ evalScore, replay })
      .where(
        and(
          eq(skillVersions.userId, userId),
          eq(skillVersions.skillName, name),
          eq(skillVersions.version, version),
        ),
      )
      .returning({ version: skillVersions.version })
      .all();
    if (updated.length === 0) throw new Error(`skill ${name} has no version ${version}`);
  }

  public async markPromoted(
    userId: string,
    name: string,
    version: number,
    promotedAt: string,
  ): Promise<void> {
    const updated = this.db.orm
      .update(skillVersions)
      .set({ promotedAt })
      .where(
        and(
          eq(skillVersions.userId, userId),
          eq(skillVersions.skillName, name),
          eq(skillVersions.version, version),
        ),
      )
      .returning({ version: skillVersions.version })
      .all();
    if (updated.length === 0) throw new Error(`skill ${name} has no version ${version}`);
  }

  public async listVersions(userId: string, name: string): Promise<readonly SkillVersion[]> {
    return this.db.orm
      .select()
      .from(skillVersions)
      .where(and(eq(skillVersions.userId, userId), eq(skillVersions.skillName, name)))
      .orderBy(skillVersions.version)
      .all();
  }

  public async record(injection: SkillInjection): Promise<void> {
    this.db.orm.insert(skillInjections).values(injection).run();
  }

  public async listByTurn(userId: string, turnId: string): Promise<readonly SkillInjection[]> {
    return this.db.orm
      .select()
      .from(skillInjections)
      .where(and(eq(skillInjections.userId, userId), eq(skillInjections.turnId, turnId)))
      .orderBy(sql`rowid`)
      .all();
  }

  public async deleteByUser(userId: string): Promise<number> {
    this.db.orm.delete(skillInjections).where(eq(skillInjections.userId, userId)).run();
    this.db.orm.delete(skillVersions).where(eq(skillVersions.userId, userId)).run();
    return this.db.orm
      .delete(skills)
      .where(eq(skills.userId, userId))
      .returning({ name: skills.name })
      .all().length;
  }
}
