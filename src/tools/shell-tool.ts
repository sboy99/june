import type { Envelope, ExecResult, ISandboxFactory, ToolContext, ToolRisk } from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { execTraced } from "./exec-traced.ts";
import { capOutput, DEFAULT_SHELL_OUTPUT_MAX_CHARS } from "./output-cap.ts";
import { ToolError } from "./tool-error.ts";
import { TOOLSET } from "./toolsets.ts";

const schema = z.object({
  command: z.string().min(1).describe("Shell command, run with `sh -c` in /work"),
});
type Args = z.infer<typeof schema>;

function render({ stdout, stderr }: ExecResult): string {
  return [stdout, stderr ? `[stderr]\n${stderr}` : ""].filter((part) => part.length > 0).join("\n");
}

/**
 * Runs a command in the Session's Sandbox. Always `ask` in the Policy; the Sandbox (no network,
 * read-only root, `/work` only) is the boundary, not the hard-deny patterns. A non-zero exit is a
 * failed result with the output and exit code, never retried; a thrown `SandboxFailure` is retried by the registry.
 */
export class ShellTool extends BaseTool<Args> {
  readonly name = "shell";
  readonly description =
    "Run a shell command in the session sandbox (working directory /work, no network). Output is capped; commands need user approval.";
  readonly risk: ToolRisk = "high";
  readonly toolset = TOOLSET.exec;
  protected readonly schema = schema;

  constructor(
    private readonly sandboxes: ISandboxFactory,
    private readonly outputMaxChars: number = DEFAULT_SHELL_OUTPUT_MAX_CHARS,
  ) {
    super();
  }

  protected async run({ command }: Args, envelope: Envelope, ctx?: ToolContext): Promise<string> {
    const result = await execTraced(this.sandboxes.forSession(envelope), command, {}, ctx);
    const output = capOutput(render(result), this.outputMaxChars);
    if (result.exitCode === 0) return output;
    throw new ToolError(`${output}\n[exit code ${result.exitCode}]`.trimStart());
  }
}
