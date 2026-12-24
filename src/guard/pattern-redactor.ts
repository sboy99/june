import { redactionMarker, type RedactionRule, redactMatches } from "@june/contracts/private-text";

import type { CheckResult } from "./check.ts";

export { redactionMarker };
/** Matches any marker `redactionMarker` produces. */
export const REDACTION_MARKER_PATTERN = /\[REDACTED:[a-z_]+\]/g;

/** `redactMatches` as a Gate's verdict. Rule order is the report order. */
export function redactWithRules(content: string, rules: readonly RedactionRule[]): CheckResult {
  const { text, redactions } = redactMatches(content, rules);
  return redactions.length === 0
    ? { action: "pass" }
    : { action: "redact", content: text, redactions };
}
