import type { GuardInput } from "@june/core";

import { Check, type CheckResult } from "./check.ts";
import { REDACTION_MARKER_PATTERN } from "./pattern-redactor.ts";

/** What is left of redacted text once markers are gone: whitespace and joining punctuation only. */
const NOTHING_LEFT = /^[\s,.;:()"'-]*$/;

/**
 * Gate 3, after the redacting Checks: denies an add or supersede whose content is empty once
 * redaction markers are removed. A Forget has no content and passes.
 */
export class EmptyMemoryCheck extends Check {
  public check(content: string, input?: GuardInput): CheckResult {
    if (input?.memoryOp?.op === "forget") return { action: "pass" };
    if (!NOTHING_LEFT.test(content.replace(REDACTION_MARKER_PATTERN, "")))
      return { action: "pass" };
    return { action: "deny", reason: "Memory is empty after redaction." };
  }
}
