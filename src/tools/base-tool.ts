import type {
  Envelope,
  ITool,
  JsonSchema,
  ToolArgs,
  ToolContext,
  ToolResult,
  ToolRisk,
} from "@june/core";
import { z } from "zod";

import { ToolError } from "./tool-error.ts";

const MAX_ISSUES_SHOWN = 3;

/**
 * Validates arguments with Zod, then calls `run`. Bad arguments and `ToolError`s become a failed
 * result, never a throw. Any other error is thrown to the registry, which retries only a `SandboxFailure`.
 */
export abstract class BaseTool<A extends ToolArgs> implements ITool {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly risk: ToolRisk;
  abstract readonly toolset: string;
  protected abstract readonly schema: z.ZodType<A>;

  public get parameters(): JsonSchema {
    return z.toJSONSchema(this.schema) as JsonSchema;
  }

  protected abstract run(args: A, envelope: Envelope, ctx?: ToolContext): Promise<string>;

  public async execute(args: ToolArgs, envelope: Envelope, ctx?: ToolContext): Promise<ToolResult> {
    const parsed = this.schema.safeParse(args);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, MAX_ISSUES_SHOWN)
        .map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`)
        .join("; ");
      return { ok: false, output: `Invalid arguments for ${this.name}: ${issues}` };
    }
    try {
      return { ok: true, output: await this.run(parsed.data, envelope, ctx) };
    } catch (error) {
      if (error instanceof ToolError) return { ok: false, output: error.message };
      throw error;
    }
  }
}
