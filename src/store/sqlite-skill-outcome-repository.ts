import type { ISkillOutcomeRepository, SkillOutcome } from "@june/core";
import { sql } from "drizzle-orm";

import type { JuneDb } from "./june-db.ts";

/** Skill injections joined to the Feedback on the same Turn; both sides are filtered by `user_id`. */
export class SqliteSkillOutcomeRepository implements ISkillOutcomeRepository {
  constructor(private readonly db: JuneDb) {}

  public async listOutcomes(userId: string): Promise<readonly SkillOutcome[]> {
    const rows = this.db.orm.all<SkillOutcome>(sql`
      SELECT i.skill_name AS skillName,
             i.version AS version,
             COUNT(DISTINCT i.turn_id) AS injections,
             COUNT(DISTINCT CASE WHEN f.id IS NOT NULL THEN i.turn_id END) AS badTurns
      FROM skill_injections i
      LEFT JOIN feedback f
        ON f.user_id = i.user_id AND f.turn_id = i.turn_id AND f.kind IN ('correction', 'thumbs_down')
      WHERE i.user_id = ${userId}
      GROUP BY i.skill_name, i.version
      ORDER BY i.skill_name, i.version
    `);
    return rows.map(({ skillName, version, injections, badTurns }) => ({
      skillName,
      version,
      injections,
      badTurns,
    }));
  }
}
