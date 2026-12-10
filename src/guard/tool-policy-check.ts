import { canonicalJson, isUnattended } from "@june/core";
import type { GuardInput, Policy, Principal, ToolRule } from "@june/core";

import { Check, type CheckResult } from "./check.ts";

interface CompiledRule {
  readonly rule: ToolRule;
  readonly pattern: RegExp | null;
}

function compileGrant(grant: readonly ToolRule[]): readonly CompiledRule[] {
  return grant.map((rule, index) => {
    if (rule.argsPattern === undefined) return { rule, pattern: null };
    try {
      return { rule, pattern: new RegExp(rule.argsPattern) };
    } catch {
      throw new Error(
        `Invalid policy: grant[${index}].argsPattern is not a valid regular expression`,
      );
    }
  });
}

const matches = ({ rule, pattern }: CompiledRule, tool: string, args: string): boolean =>
  rule.tool === tool && (pattern === null || pattern.test(args));

/**
 * Gate 2: decides allow (pass), ask or deny for a Tool call from the Policy of the Envelope's Principal.
 * Order: hard-deny patterns (deny rules with an args pattern), then the first matching rule,
 * then deny for anything the Grant does not cover. A Grant on the input (a sub-agent's) is used instead of the Principal's own. Rules are never read from env.
 */
export class ToolPolicyCheck extends Check {
  private readonly grants: ReadonlyMap<Principal, readonly CompiledRule[]>;

  /** Grants passed with a call (a sub-agent's) are compiled once per Grant object. */
  private readonly passed = new WeakMap<readonly ToolRule[], readonly CompiledRule[]>();

  constructor(policies: Partial<Record<Principal, Policy>>) {
    super();
    const entries = Object.entries(policies) as [Principal, Policy][];
    this.grants = new Map(
      entries.map(([principal, policy]) => [principal, compileGrant(policy.grant)]),
    );
  }

  private compiledFor(grant: readonly ToolRule[]): readonly CompiledRule[] {
    const known = this.passed.get(grant);
    if (known) return known;
    const compiled = compileGrant(grant);
    this.passed.set(grant, compiled);
    return compiled;
  }

  public check(_content: string, input?: GuardInput): CheckResult {
    const call = input?.toolCall;
    if (!call) return { action: "deny", reason: "no tool call to check" };
    const grant = input.grant
      ? this.compiledFor(input.grant)
      : this.grants.get(input.envelope.principal);
    if (!grant) return { action: "deny", reason: "no policy for this principal" };

    const args = canonicalJson(call.args);
    const hardDeny = grant.find(
      (c) => c.rule.verdict === "deny" && c.pattern && matches(c, call.toolName, args),
    );
    if (hardDeny) return { action: "deny", reason: "tool call matches a hard-deny pattern" };

    const match = grant.find((c) => matches(c, call.toolName, args));
    if (!match) return { action: "deny", reason: "tool is not granted" };
    if (match.rule.verdict === "allow") return { action: "pass" };
    if (match.rule.verdict === "ask") {
      // Nobody is present to answer an Approval when the Principal is Unattended.
      if (isUnattended(input.envelope.principal))
        return { action: "deny", reason: "approval is not available unattended" };
      return { action: "ask", reason: "tool call needs approval" };
    }
    return { action: "deny", reason: "tool call is denied by policy" };
  }
}
