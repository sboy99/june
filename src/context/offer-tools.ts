import { estimateToolSpecsTokens } from "@june/core";
import type {
  IToolOffer,
  NarrowToCeiling,
  Policy,
  SkillMatch,
  ToolSelection,
  ToolSpec,
} from "@june/core";

import { resolveTools } from "./resolve-tools.ts";

/** What the Loop runs with: the Policy (narrowed to a Skill's Tool ceiling), the selection and the specs of its first Step. */
export interface BuiltTools {
  readonly policy: Policy;
  readonly selection: ToolSelection;
  readonly specs: readonly ToolSpec[];
}

/** The tools of one Turn and what they cost. */
export interface OfferedTools {
  readonly built: BuiltTools;
  /** Estimated tokens of `built.specs`. */
  readonly tokens: number;
  /** Granted tool tokens the selection held back. */
  readonly savedTokens: number;
  /** The most tool tokens any Loop of the Policy may be offered; sizes the next Turn. */
  readonly maxTokens: number;
}

type Offer = Pick<IToolOffer, "offeredSpecs">;

/**
 * The most tool-definition tokens any Loop of the Policy may be offered: every granted tool (a
 * fallback selection) plus a `tools.load` listing every granted toolset.
 */
function maxOfferTokens(offer: Offer, policy: Policy): number {
  const nothingSelected: ToolSelection = { mode: "matched", toolsets: [] };
  return (
    estimateToolSpecsTokens(offer.offeredSpecs(policy)) +
    estimateToolSpecsTokens(offer.offeredSpecs(policy, nothingSelected))
  );
}

/** Combines the matched selection with the Skill ("Skill wins") and prices what the Loop will offer. */
export function offerTools(
  offer: Offer,
  narrow: NarrowToCeiling,
  policy: Policy,
  selection: ToolSelection,
  skill: SkillMatch | undefined,
): OfferedTools {
  const resolved = resolveTools(policy, selection, skill, narrow);
  const specs = offer.offeredSpecs(resolved.policy, resolved.selection);
  const tokens = estimateToolSpecsTokens(specs);
  const granted = estimateToolSpecsTokens(offer.offeredSpecs(resolved.policy));
  return {
    built: { ...resolved, specs },
    tokens,
    savedTokens: granted - tokens,
    maxTokens: maxOfferTokens(offer, policy),
  };
}
