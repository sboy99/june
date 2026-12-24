import { PII_RULES } from "@june/contracts/private-text";

import { Check, type CheckResult } from "./check.ts";
import { redactWithRules } from "./pattern-redactor.ts";

/** Email, phone and Luhn-validated payment-card numbers. */
export class PiiPatternCheck extends Check {
  public check(content: string): CheckResult {
    return redactWithRules(content, PII_RULES);
  }
}
