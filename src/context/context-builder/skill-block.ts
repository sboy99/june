import type { ISkillMatcher, MatchedSkill } from "@june/core";

import type { ContextTurn } from "./types.ts";
import { without } from "./without.ts";

/** The `<skill>` block of a Turn: at most one active Skill as guidance. Knows nothing of tools. */
export class SkillBlock {
  constructor(
    private readonly matcher: ISkillMatcher | undefined,
    private readonly warn?: (message: string) => void,
  ) {}

  /** Any failure means a Turn without a Skill. */
  public async match(
    text: string,
    turn: Pick<ContextTurn, "envelope">,
  ): Promise<MatchedSkill | null> {
    if (!this.matcher) return null;
    try {
      return await this.matcher.match(turn.envelope.userId, text);
    } catch (error) {
      return without(this.warn, "skill", error);
    }
  }
}
