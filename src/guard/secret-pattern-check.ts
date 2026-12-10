import { Check, type CheckResult } from "./check.ts";
import { type RedactionRule, redactWithRules } from "./pattern-redactor.ts";

// Token prefixes are unanchored so a key glued to preceding word characters is still caught
// (failing closed on rare look-alikes such as "task-...").
// Order matters: wider shapes (PEM block, bearer header) run before the tokens they may contain.
const SECRET_RULES: readonly RedactionRule[] = [
  {
    kind: "private_key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { kind: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { kind: "jwt", pattern: /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g },
  { kind: "openai_key", pattern: /sk-[A-Za-z0-9_-]{20,}/g },
  { kind: "june_api_token", pattern: /june_[A-Za-z0-9_-]{32,}/g },
  { kind: "github_token", pattern: /gh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: "aws_key", pattern: /AKIA[0-9A-Z]{16}\b/g },
];

/**
 * API-key, token and private-key shapes. Stateless and pure, so Gate 4's StreamGuard (#21)
 * can call `check` on a held window of reply text exactly as Gate 1 does on input.
 */
export class SecretPatternCheck extends Check {
  public check(content: string): CheckResult {
    return redactWithRules(content, SECRET_RULES);
  }
}
