import { Check, type CheckResult } from "./check.ts";

/** Input only: denies text longer than `maxChars`. */
export class SizeCapCheck extends Check {
  constructor(private readonly maxChars: number) {
    super();
  }

  public check(content: string): CheckResult {
    if (content.length <= this.maxChars) return { action: "pass" };
    return { action: "deny", reason: `Input is too long (limit ${this.maxChars} characters).` };
  }
}
