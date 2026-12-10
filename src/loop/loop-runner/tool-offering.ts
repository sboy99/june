import { ALL_TOOLS, estimateToolSpecsTokens } from "@june/core";
import type { IToolRuntime, Policy, ToolQuery, ToolSelection, ToolSpec } from "@june/core";

import { offeredTools } from "../offered-tools.ts";
import { heldBackToolsets, isLoadGranted, MAX_TOOL_LOADS, toolsLoadSpec } from "../tools-load.ts";
import type { SelectScope, ToolsetSelector } from "../toolset-selector.ts";
import type { Loads, Offer } from "./types.ts";

/** Which tools a Loop offers the model and how toolsets are matched to a request. */
export class ToolOffering {
  constructor(
    private readonly tools: Pick<IToolRuntime, "list">,
    private readonly selector: Pick<ToolsetSelector, "select"> | undefined,
    private readonly toolsetDescriptions: Readonly<Record<string, string>>,
  ) {}

  /**
   * The specs one Step offers: the selected granted tools, then `tools.load` while a granted toolset
   * is held back, the Loop has loads left and the Policy does not deny it. Sorted, so an unchanged
   * selection keeps its prefix.
   */
  public offer(policy: Policy, { selection, count }: Loads): Offer {
    const tools = this.tools.list();
    const heldBack = heldBackToolsets(policy, tools, selection);
    const selected = offeredTools(policy, tools, selection);
    const canLoad = heldBack.length > 0 && count < MAX_TOOL_LOADS && isLoadGranted(policy);
    const specs: readonly ToolSpec[] = canLoad
      ? [...selected, toolsLoadSpec(heldBack, tools, this.toolsetDescriptions)]
      : selected;
    return { specs, tokens: estimateToolSpecsTokens(specs) };
  }

  /** The `ToolsetSelector`, or every granted tool without one. */
  public async select(
    policy: Policy,
    query: ToolQuery,
    scope: SelectScope,
  ): Promise<ToolSelection> {
    return this.selector
      ? this.selector.select(policy, this.tools.list(), query, scope)
      : ALL_TOOLS;
  }
}
