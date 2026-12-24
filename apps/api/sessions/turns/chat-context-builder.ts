import type { BuiltContext } from "@june/context";
import {
  CONTEXT_COMPONENTS,
  type ContextBudget,
  contextBudgetAttributes,
  type IMetrics,
  type ITraceSpan,
  type Message,
  METRIC,
} from "@june/core";
import type { TurnContextBuilder, TurnContextResult } from "@june/turn";

import type { TurnDeps } from "./deps.ts";
import { ToolQueryBuilder } from "./tool-query.ts";
import { traced } from "./traced.ts";

/**
 * The context build of a chat Turn: it selects the Turn's tools, matching on the previous Turn too,
 * and reports the context budget.
 */
export class ChatContextBuilder implements TurnContextBuilder {
  private readonly toolQueries: ToolQueryBuilder;

  constructor(private readonly deps: TurnDeps) {
    this.toolQueries = new ToolQueryBuilder(deps.toolCalls, deps.logger);
  }

  public build(
    history: readonly Message[],
    userMessage: string,
    turn: Parameters<TurnContextBuilder["build"]>[2],
  ): Promise<TurnContextResult> {
    return traced(this.deps, turn.parent, "context.build", async (span) => {
      const built: BuiltContext = await this.deps.context.build(history, userMessage, {
        ...turn,
        toolQuery: await this.toolQueries.build(turn.envelope, history, userMessage),
        toolsParent: span,
      });
      if (!built.tools)
        throw new Error(
          "context built without tools: the builder needs a toolOffer and narrowToCeiling",
        );
      recordBudget(span, this.deps.metrics, built.budget);
      span.setAttribute("context.window_tokens", built.window.windowTokens);
      span.setAttribute("context.reserve_tokens", built.window.reserveTokens);
      span.setAttribute("tools.selection", built.tools.selection.mode);
      return built;
    });
  }
}

/** The Turn's context budget as `context.tokens.<component>` span attributes and one `context.tokens` observation per component. */
function recordBudget(
  span: ITraceSpan,
  metrics: IMetrics | undefined,
  budget: ContextBudget,
): void {
  for (const [key, value] of Object.entries(contextBudgetAttributes(budget)))
    span.setAttribute(key, value);
  for (const component of CONTEXT_COMPONENTS) {
    metrics?.histogram(METRIC.contextTokens, budget.tokens[component], {
      component,
    });
  }
}
