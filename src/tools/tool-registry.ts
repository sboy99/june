import { safeErrorText } from "@june/core";
import type { Envelope, ITool, IToolRuntime, ToolCall, ToolResult } from "@june/core";

const MAX_ATTEMPTS = 2;

/** Executes approved calls. A thrown execution failure (sandbox or timeout) is retried once. */
export class ToolRegistry implements IToolRuntime {
  private readonly byName: ReadonlyMap<string, ITool>;

  constructor(private readonly tools: readonly ITool[]) {
    this.byName = new Map(tools.map((tool) => [tool.name, tool]));
  }

  list(): readonly ITool[] {
    return this.tools;
  }

  async run(call: ToolCall, envelope: Envelope): Promise<ToolResult> {
    const tool = this.byName.get(call.toolName);
    if (!tool) return { ok: false, output: `Unknown tool: ${call.toolName}` };
    let failure: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        return await tool.execute(call.args, envelope);
      } catch (error) {
        failure = error;
      }
    }
    return { ok: false, output: `Tool failed: ${safeErrorText(failure)}` };
  }
}
