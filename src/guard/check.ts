import type { GuardInput, Redaction } from "@june/core";

export type CheckResult =
  | { readonly action: "pass" }
  | {
      readonly action: "redact";
      readonly content: string;
      readonly redactions: readonly Redaction[];
    }
  /** Gate 2 only: the call may proceed after an Approval. */
  | { readonly action: "ask"; readonly reason: string }
  | { readonly action: "deny"; readonly reason: string };

/**
 * One deterministic, cheap rule applied to text. Checks are pure: no I/O, no model.
 * `input` is the whole GuardInput when the pipeline has one (Gate 2 reads the Tool call and Principal from it).
 */
export abstract class Check {
  public abstract check(content: string, input?: GuardInput): CheckResult;
}
