import type { ISkillRepository, Skill, SkillVersion } from "@june/core";
import { and, eq, sql } from "drizzle-orm";
import type { JuneDb } from "./june-db.ts";
import { skills, skillVersions } from "./schema.ts";

export class SqliteSkillRepository implements ISkillRepository {
  constructor(private readonly db: JuneDb) {}

  async save(skill: Skill): Promise<void> {
    const { userId: _userId, name: _name, createdAt: _createdAt, ...changes } = skill;
    this.db.orm
      .insert(skills)
      .values(skill)
      .onConflictDoUpdate({ target: [skills.userId, skills.name], set: changes })
      .run();
  }

  async find(userId: string, name: string): Promise<Skill | null> {
    return this.db.orm.select().from(skills).where(and(eq(skills.userId, userId), eq(skills.name, name))).get() ?? null;
  }

  async listByUser(userId: string): Promise<readonly Skill[]> {
    return this.db.orm.select().from(skills).where(eq(skills.userId, userId)).orderBy(skills.createdAt, sql`rowid`).all();
  }

  async addVersion(version: SkillVersion): Promise<void> {
    this.db.orm.insert(skillVersions).values({ ...version, toolCeiling: [...version.toolCeiling] }).run();
  }

  async listVersions(userId: string, name: string): Promise<readonly SkillVersion[]> {
    return this.db.orm
      .select()
      .from(skillVersions)
      .where(and(eq(skillVersions.userId, userId), eq(skillVersions.skillName, name)))
      .orderBy(skillVersions.version)
      .all();
  }

  async deleteByUser(userId: string): Promise<number> {
    this.db.orm.delete(skillVersions).where(eq(skillVersions.userId, userId)).run();
    return this.db.orm.delete(skills).where(eq(skills.userId, userId)).returning({ name: skills.name }).all().length;
  }
}
