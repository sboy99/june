import type { ToolArgs } from "@june/core";

/** Turns raw tool text into the form that may be stored, streamed or traced: redacted, then capped. */
export interface StoredForm {
  text(text: string): string;
  args(args: ToolArgs): ToolArgs;
  /** A model-chosen identifier (tool name, call id): redacted, then capped short. */
  name(name: string): string;
}

/** Longest tool name or call id kept in stored or streamed form. */
const NAME_MAX_CHARS = 64;
const TRUNCATED = "…[truncated]";

/** `redact` must remove secrets and PII; `maxChars` caps what is kept. Redaction runs first so a cut cannot expose a secret. */
export function createStoredForm(redact: (text: string) => string, maxChars: number): StoredForm {
  const cap = (text: string): string =>
    text.length <= maxChars ? text : `${text.slice(0, maxChars)}${TRUNCATED}`;
  return {
    text: (text) => cap(redact(text)),
    name: (name) => {
      const redacted = redact(name);
      return redacted.length <= NAME_MAX_CHARS
        ? redacted
        : `${redacted.slice(0, NAME_MAX_CHARS)}${TRUNCATED}`;
    },
    args: (args) => {
      const json = JSON.stringify(args);
      return json.length <= maxChars ? args : { truncated: cap(redact(json)) };
    },
  };
}
