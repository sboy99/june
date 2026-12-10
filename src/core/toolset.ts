/** Toolsets every Loop is offered whatever the query, when the Grant allows them. */
export const PINNED_TOOLSETS: readonly string[] = ["files"];

/** Toolsets offered whenever the new message holds an http(s) link, when the Grant allows them. */
export const LINK_TOOLSETS: readonly string[] = ["web"];

const LINK_PATTERN = /https?:\/\/\S+/i;

/** True when the text holds an http(s) link: the user points at a page, so the web is needed whatever the words say. */
export function hasLink(text: string): boolean {
  return LINK_PATTERN.test(text);
}

/**
 * How the offered toolsets were chosen. `all`: no selector, every granted tool. `matched`: by intent.
 * `skill`: the injected Skill's Tool ceiling decides. `fallback`: selection failed, every granted tool.
 */
export type ToolSelectionMode = "all" | "matched" | "skill" | "fallback";

/** Which toolsets a Loop offers. `toolsets: null` offers every tool the Grant allows. Selection never widens the Grant. */
export interface ToolSelection {
  readonly mode: ToolSelectionMode;
  readonly toolsets: readonly string[] | null;
}

/** Every granted tool: the Loop without a selector, as before toolsets. */
export const ALL_TOOLS: ToolSelection = { mode: "all", toolsets: null };
/** With a Skill injected, its Tool ceiling (already in the narrowed Grant) decides; no matching. */
export const SKILL_TOOLS: ToolSelection = { mode: "skill", toolsets: null };

/** What toolset selection matches on. */
export interface ToolQuery {
  /** The new user message, the Schedule prompt, or the delegated task. */
  readonly text: string;
  /** The previous Turn's user message, matched together with `text`. */
  readonly previous?: string;
  /** Tools the previous Turn called; their toolsets stay offered. */
  readonly calledTools?: readonly string[];
}
