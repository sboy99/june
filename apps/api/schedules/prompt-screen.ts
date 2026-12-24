import { ArgsRedactionCheck, redactSecretsAndPii } from "@june/guard";

/** Personal details: redacted as the `cronjob` tool does, not a reason to refuse. */
const PERSONAL_KINDS: ReadonlySet<string> = new Set(["email", "phone"]);

const check = new ArgsRedactionCheck();

/** The text as it may be stored, or null when it carries a secret (a key, token or card number). */
export function screenScheduleText(text: string): string | null {
  const result = check.check(text);
  const secret =
    result.action === "redact" && result.redactions.some((r) => !PERSONAL_KINDS.has(r.kind));
  return secret ? null : redactSecretsAndPii(text);
}
