import { HistoryWindow } from "./history-window.ts";
import { MemoriesBlock } from "./memories-block.ts";
import { SkillBlock } from "./skill-block.ts";
import { ToolStep } from "./tool-step.ts";
import type { ContextBuilderDeps } from "./types.ts";

/** The layout sections `ContextBuilder` composes. */
export interface ContextParts {
  readonly history: Pick<HistoryWindow, "cut" | "tokens" | "withoutSeen">;
  readonly skill: Pick<SkillBlock, "match">;
  readonly memories: Pick<MemoriesBlock, "recall" | "block" | "tokens">;
  readonly tools: Pick<ToolStep, "select" | "offer">;
}

/** Builds the default sections for a builder's deps. */
export function createContextParts(deps: ContextBuilderDeps): ContextParts {
  return {
    history: new HistoryWindow(),
    skill: new SkillBlock(deps.skillMatcher, deps.warn),
    memories: new MemoriesBlock(deps.memory),
    tools: new ToolStep(deps),
  };
}
