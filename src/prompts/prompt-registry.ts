import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { IPromptRegistry, Prompt } from "@june/core";

const VERSION_ID_LENGTH = 12;
const PROMPT_NAME = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Reads `<dir>/<name>.md` on every `get`, so an edited file shows its new `versionId` on the next
 * call. The id is the first 12 hex characters of the text's SHA-256.
 */
export class PromptRegistry implements IPromptRegistry {
  constructor(private readonly dir: string) {}

  public get(name: string): Prompt {
    if (!PROMPT_NAME.test(name)) throw new Error(`Invalid prompt name: ${name}`);
    let text: string;
    try {
      // Trailing whitespace is not part of the prompt, so editors adding a final newline do not change the id.
      text = readFileSync(join(this.dir, `${name}.md`), "utf8").trimEnd();
    } catch {
      throw new Error(`Prompt not found: ${name} (looked in ${this.dir})`);
    }
    const versionId = new Bun.CryptoHasher("sha256")
      .update(text)
      .digest("hex")
      .slice(0, VERSION_ID_LENGTH);
    return { text, versionId };
  }
}
