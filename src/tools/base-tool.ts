import { z } from "zod";
import type { Envelope, ITool, JsonSchema, ToolArgs, ToolResult, ToolRisk } from "@june/core";
import { ToolError } from "./tool-error.ts";

const MAX_ISSUES_SHOWN = 3;

/**
 * Validates arguments with Zod, then calls `run`. Bad arguments and `ToolError`s become a failed
 * result, never a throw. Any other error is an execution failure the registry may retry.
 */
export abstract class BaseTool<A extends ToolArgs> implements ITool {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly risk: ToolRisk;
  protected abstract readonly schema: z.ZodType<A>;

  get parameters(): JsonSchema {
    return z.toJSONSchema(this.schema) as JsonSchema;
  }

  protected abstract run(args: A, envelope: Envelope): Promise<string>;

  async execute(args: ToolArgs, envelope: Envelope): Promise<ToolResult> {
    const parsed = this.schema.safeParse(args);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, MAX_ISSUES_SHOWN)
        .map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`)
        .join("; ");
      return { ok: false, output: `Invalid arguments for ${this.name}: ${issues}` };
    }
    try {
      return { ok: true, output: await this.run(parsed.data, envelope) };
    } catch (error) {
      if (error instanceof ToolError) return { ok: false, output: error.message };
      throw error;
    }
  }
}
