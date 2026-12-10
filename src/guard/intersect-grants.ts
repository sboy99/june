import type { ToolRule, ToolVerdict } from "@june/core";

const STRICTNESS: Readonly<Record<ToolVerdict, number>> = { allow: 0, ask: 1, deny: 2 };

const stricter = (a: ToolVerdict, b: ToolVerdict): ToolVerdict =>
  STRICTNESS[a] >= STRICTNESS[b] ? a : b;

/** The verdict for a tool across all its args: the first rule with no args pattern. */
function wholeToolVerdicts(grant: readonly ToolRule[]): ReadonlyMap<string, ToolVerdict> {
  const verdicts = new Map<string, ToolVerdict>();
  for (const rule of grant) {
    if (rule.argsPattern === undefined && !verdicts.has(rule.tool))
      verdicts.set(rule.tool, rule.verdict);
  }
  return verdicts;
}

const isHardDeny = (rule: ToolRule): boolean =>
  rule.verdict === "deny" && rule.argsPattern !== undefined;

/**
 * Intersects two Grants into one: a tool gets through only if both Grants cover it, and a deny from
 * either wins (ask beats allow). Hard-deny patterns from both are kept and run first. A pattern-limited
 * allow or ask never widens the result, so a tool covered only that way is not granted.
 */
export function intersectGrants(
  a: readonly ToolRule[],
  b: readonly ToolRule[],
): readonly ToolRule[] {
  const fromB = wholeToolVerdicts(b);
  const combined: ToolRule[] = [];
  for (const [tool, verdictA] of wholeToolVerdicts(a)) {
    const verdictB = fromB.get(tool);
    if (verdictB !== undefined) combined.push({ tool, verdict: stricter(verdictA, verdictB) });
  }
  return [...a.filter(isHardDeny), ...b.filter(isHardDeny), ...combined];
}
