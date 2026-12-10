import type { Policy, ToolRule } from "./policy.ts";
import type { ToolQuery, ToolSelection } from "./toolset.ts";
import type { ITraceSpan } from "./trace.ts";

/** The Skill put into a Turn: what the caller records and narrows the Grant with. */
export interface SkillMatch {
  readonly name: string;
  readonly version: number;
  readonly toolCeiling: readonly string[];
  readonly similarity: number;
}

/** A matched Skill and the `<skill>` block to send. */
export interface MatchedSkill {
  readonly match: SkillMatch;
  readonly block: string;
}

/** Picks at most one Skill to guide a message. Embeddings today; the method can change behind this port. */
export interface ISkillMatcher {
  match(userId: string, text: string): Promise<MatchedSkill | null>;
}

/** Where a tool match is traced. */
export interface ToolMatchScope {
  readonly traceId?: string;
  readonly parent?: ITraceSpan;
}

/** Picks the toolsets a Loop offers by intent. Never widens the Grant. */
export interface IToolMatcher {
  select(policy: Policy, query: ToolQuery, scope: ToolMatchScope): Promise<ToolSelection>;
}

/** Narrows a Grant to a Skill's Tool ceiling (`narrowToCeiling` in `src/guard`). */
export type NarrowToCeiling = (
  grant: readonly ToolRule[],
  toolCeiling: readonly string[],
) => readonly ToolRule[];
