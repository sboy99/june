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
export function pickToolsets(candidates: readonly ToolsetCandidate[], limits: PickLimits): readonly string[] {
  const kept = candidates.filter((c) => limits.kept.includes(c.name));
  const matched = candidates
    .filter((c) => !limits.kept.includes(c.name) && c.score >= limits.threshold)
    .toSorted((a, b) => b.score - a.score);
  const picked = kept.map((c) => c.name);
  let spent = kept.reduce((sum, c) => sum + c.tokens, 0);
  let added = 0;
  for (const candidate of matched) {
    if (added >= limits.maxMatched) break;
    if (spent + candidate.tokens > limits.budgetTokens) continue;
    picked.push(candidate.name);
    spent += candidate.tokens;
    added += 1;
  }
  return picked;
}
