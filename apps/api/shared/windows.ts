import {
  assertWindowsFit,
  loadLlmConfig,
  loadWindowConfig,
  resolveTierWindows,
  type Config,
  type Env,
  type TierModels,
  type TierWindow,
  type TierWindows,
} from "@june/config";
import type { SoulProvider } from "@june/context";
import { estimateTokens, estimateToolSpecsTokens } from "@june/core";
import type { IToolOffer, Policy } from "@june/core";
import { FAKE_MODEL_NAME } from "./models.ts";

/** The toolset every Loop is offered whatever the query (`files`). Toolset selection (D6) reads it too. */
export const PINNED_TOOLS: readonly string[] = ["files.list", "files.read", "files.write"];

export interface WindowsDeps {
  readonly config: Config;
  readonly env: Env;
  /** Logs once per model the table does not list. */
  readonly warn: (message: string) => void;
}

/** The models behind each Tier: the env's, or the fake model offline. */
function tierModels(config: Config, env: Env): TierModels {
  if (config.fakeModel) return { main: FAKE_MODEL_NAME, small: FAKE_MODEL_NAME };
  const llm = loadLlmConfig(env);
  return { main: llm.mainModel, small: llm.smallModel, fallback: llm.fallbackModel };
}

/** Each Tier's window and output reserve, from env overrides, then the checked-in model-info table, then 32 000. */
export function resolveWindows({ config, env, warn }: WindowsDeps): TierWindows {
  return resolveTierWindows(tierModels(config, env), loadWindowConfig(env), config.modelInfo, warn);
}

/**
 * Startup check: every Tier window holds the reserve, the Soul, the pinned toolset (as `policy`
 * would offer it) and the minimum history. Throws a `ConfigError` naming the variable otherwise.
 */
export function assertContextFits(windows: Readonly<Record<string, TierWindow>>, soul: SoulProvider, offer: IToolOffer, policy: Policy): void {
  const pinned = offer.offeredSpecs(policy).filter((spec) => PINNED_TOOLS.includes(spec.name));
  assertWindowsFit(windows, { soulTokens: estimateTokens(soul.text), pinnedToolTokens: estimateToolSpecsTokens(pinned) });
}
