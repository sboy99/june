import { isSandboxFailure, safeErrorText } from "@june/core";
import type { Envelope, ITool, IToolRuntime, ToolCall, ToolContext, ToolResult } from "@june/core";

/**
 * Executes approved calls. A `SandboxFailure` (the Sandbox failed or timed out) is retried once,
 * inside a `tool.retry` span so the retry shows in the trace. Any other error is not retried: a
 * tool that already acted (`files.write`, `shell`) must not run twice for an unrelated failure.
 */
export class ToolRegistry implements IToolRuntime {
  private readonly byName: ReadonlyMap<string, ITool>;

  constructor(private readonly tools: readonly ITool[]) {
    this.byName = new Map(tools.map((tool) => [tool.name, tool]));
  }

  public list(): readonly ITool[] {
    return this.tools;
  }

  public async run(call: ToolCall, envelope: Envelope, ctx?: ToolContext): Promise<ToolResult> {
    const tool = this.byName.get(call.toolName);
    if (!tool) return { ok: false, output: `Unknown tool: ${call.toolName}` };
    try {
      return await this.attempt(tool, call, envelope, ctx);
    } catch (error) {
      return { ok: false, output: `Tool failed: ${safeErrorText(error)}` };
    }
  }

  private async attempt(
    tool: ITool,
    call: ToolCall,
    envelope: Envelope,
    ctx?: ToolContext,
  ): Promise<ToolResult> {
    try {
      return await tool.execute(call.args, envelope, ctx);
    } catch (error) {
      if (!isSandboxFailure(error)) throw error;
      const retry = (): Promise<ToolResult> => tool.execute(call.args, envelope, ctx);
      return ctx?.trace ? ctx.trace("tool.retry", retry) : retry();
    }
  }
}
