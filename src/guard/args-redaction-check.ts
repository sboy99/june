import { Check, type CheckResult } from "./check.ts";
import { PiiPatternCheck } from "./pii-pattern-check.ts";
import { SecretPatternCheck } from "./secret-pattern-check.ts";

/** Gate 2: redacts secrets and PII in a Tool call's canonical JSON, so args are safe to store or show. */
export class ArgsRedactionCheck extends Check {
  private readonly secrets = new SecretPatternCheck();
  private readonly pii = new PiiPatternCheck();

  public check(content: string): CheckResult {
    const first = this.secrets.check(content);
    const afterSecrets = first.action === "redact" ? first.content : content;
    const second = this.pii.check(afterSecrets);
    if (second.action !== "redact") return first;
    if (first.action !== "redact") return second;
    return {
      action: "redact",
      content: second.content,
      redactions: [...first.redactions, ...second.redactions],
    };
  }
}
