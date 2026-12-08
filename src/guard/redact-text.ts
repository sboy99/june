import { ArgsRedactionCheck } from "./args-redaction-check.ts";

const check = new ArgsRedactionCheck();

/** Text with secrets and PII replaced by markers. Pure; used for anything stored, streamed or traced from a tool. */
export function redactSecretsAndPii(text: string): string {
  const result = check.check(text);
  return result.action === "redact" ? result.content : text;
}
