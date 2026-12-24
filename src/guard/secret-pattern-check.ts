import { SECRET_RULES } from "@june/contracts/private-text";

import { Check, type CheckResult } from "./check.ts";
import { redactWithRules } from "./pattern-redactor.ts";

/**
 * API-key, token and private-key shapes. Stateless and pure, so Gate 4's StreamGuard (#21)
 * can call `check` on a held window of reply text exactly as Gate 1 does on input.
 */
export class SecretPatternCheck extends Check {
  public check(content: string): CheckResult {
    return redactWithRules(content, SECRET_RULES);
  }
}
