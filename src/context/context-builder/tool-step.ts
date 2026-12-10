import { ALL_TOOLS } from "@june/core";
import type {
  IToolMatcher,
  IToolOffer,
  NarrowToCeiling,
  SkillMatch,
  ToolSelection,
} from "@june/core";

import { type OfferedTools, offerTools } from "../offer-tools.ts";
import type { ContextTurn } from "./types.ts";
import { without } from "./without.ts";

/** A tool matcher that throws offers every granted tool (context engineering decision 7.7). */
const TOOLS_FALLBACK: ToolSelection = { mode: "fallback", toolsets: null };

export interface ToolStepDeps {
  readonly toolMatcher?: IToolMatcher | undefined;
  readonly toolOffer?: Pick<IToolOffer, "offeredSpecs"> | undefined;
  readonly narrowToCeiling?: NarrowToCeiling | undefined;
  readonly warn?: ((message: string) => void) | undefined;
}

/** The tool step of a Turn: which toolsets match the query, and what the Loop will offer. */
export class ToolStep {
  constructor(private readonly deps: ToolStepDeps) {}

  /**
   * The toolsets matched to the query; knows nothing of Skills. Null without a tool step. No matcher
   * offers every granted tool; a throwing one is told through `warn` and falls back to every granted tool.
   */
  public async select(text: string, turn: ContextTurn): Promise<ToolSelection | null> {
    const { toolMatcher, toolOffer, warn } = this.deps;
    if (!turn.policy || !toolOffer) return null;
    if (!toolMatcher) return ALL_TOOLS;
    const parent = turn.toolsParent ?? turn.parent;
    try {
      return await toolMatcher.select(turn.policy, turn.toolQuery ?? { text }, {
        traceId: turn.envelope.traceId,
        ...(parent ? { parent } : {}),
      });
    } catch (error) {
      without(warn, "tools", error);
      return TOOLS_FALLBACK;
    }
  }

  /** The tools the Loop will offer once "Skill wins" is applied; null without a tool step. */
  public offer(
    turn: ContextTurn,
    selection: ToolSelection | null,
    skill: SkillMatch | undefined,
  ): OfferedTools | null {
    const { toolOffer, narrowToCeiling } = this.deps;
    if (!selection || !turn.policy || !toolOffer || !narrowToCeiling) return null;
    return offerTools(toolOffer, narrowToCeiling, turn.policy, selection, skill);
  }
}
