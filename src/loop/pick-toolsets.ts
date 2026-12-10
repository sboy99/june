/** A granted toolset: its similarity to the query and the estimated tokens of its specs. */
export interface ToolsetCandidate {
  readonly name: string;
  readonly score: number;
  readonly tokens: number;
}

export interface PickLimits {
  /** Offered whatever the score (pinned core, toolsets the previous Turn called), when they are candidates. */
  readonly kept: readonly string[];
  /** Minimum cosine similarity for a toolset to be matched. */
  readonly threshold: number;
  /** At most this many matched toolsets besides the kept ones. */
  readonly maxMatched: number;
  /** Tokens the offered specs may take; kept toolsets always fit. */
  readonly budgetTokens: number;
}

/**
 * The toolsets to offer: every kept candidate, then matched candidates best first while the cap
 * and the tool budget allow. Only candidates can be picked, so the Grant bounds the result.
 */
export function pickToolsets(
  candidates: readonly ToolsetCandidate[],
  limits: PickLimits,
): readonly string[] {
  const kept = candidates.filter((c) => limits.kept.includes(c.name));
  const matched = candidates
    .filter((c) => !limits.kept.includes(c.name) && c.score >= limits.threshold)
    .toSorted((a, b) => b.score - a.score);
  const start = {
    picked: kept.map((c) => c.name),
    spent: kept.reduce((sum, c) => sum + c.tokens, 0),
    added: 0,
  };
  return matched.reduce((acc, candidate) => {
    if (acc.added >= limits.maxMatched || acc.spent + candidate.tokens > limits.budgetTokens)
      return acc;
    return {
      picked: [...acc.picked, candidate.name],
      spent: acc.spent + candidate.tokens,
      added: acc.added + 1,
    };
  }, start).picked;
}
