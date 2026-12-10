import type { Redaction } from "@june/core";

import type { CheckResult } from "./check.ts";

export interface RedactionRule {
  readonly kind: string;
  /** Must carry the `g` flag. */
  readonly pattern: RegExp;
  /** Extra validation of a match, e.g. a Luhn check; a rejected match is left untouched. */
  readonly accept?: (match: string) => boolean;
}

export const redactionMarker = (kind: string): string => `[REDACTED:${kind}]`;
/** Matches any marker `redactionMarker` produces. */
export const REDACTION_MARKER_PATTERN = /\[REDACTED:[a-z_]+\]/g;

/** Applies rules in order, each over the output of the previous one. Rule order is the report order. */
export function redactWithRules(content: string, rules: readonly RedactionRule[]): CheckResult {
  let text = content;
  const redactions: Redaction[] = [];
  for (const rule of rules) {
    let count = 0;
    text = text.replace(rule.pattern, (match) => {
      if (rule.accept && !rule.accept(match)) return match;
      count += 1;
      return redactionMarker(rule.kind);
    });
    if (count > 0) redactions.push({ kind: rule.kind, count });
  }
  return redactions.length === 0
    ? { action: "pass" }
    : { action: "redact", content: text, redactions };
}
