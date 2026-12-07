import type { Redaction } from "@june/core";

export type CheckResult =
  | { readonly action: "pass" }
  | { readonly action: "redact"; readonly content: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly reason: string };

/** One deterministic, cheap rule applied to text. Checks are pure: no I/O, no model. */
export abstract class Check {
  abstract check(content: string): CheckResult;
}
