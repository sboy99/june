import { z } from "zod";
import type { Envelope, ExecResult, ISandboxFactory, ToolRisk } from "@june/core";
import { BaseTool } from "./base-tool.ts";
import { ToolError } from "./tool-error.ts";

const schema = z.object({ command: z.string().min(1).describe("Shell command, run with `sh -c` in /work") });
type Args = z.infer<typeof schema>;

/** Output cap (characters) when the caller passes none; matches `JUNE_TOOL_OUTPUT_MAX_BYTES`. */
export const DEFAULT_SHELL_OUTPUT_MAX_CHARS = 8192;

function render({ stdout, stderr }: ExecResult): string {
  return [stdout, stderr ? `[stderr]\n${stderr}` : ""].filter((part) => part.length > 0).join("\n");
}

/** Cuts text at `maxChars` and says so, so the model knows the rest is missing. */
export function capOutput(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n[output truncated: ${text.length - maxChars} more characters not shown]`;
}

/**
 * Runs a command in the Session's Sandbox. Always `ask` in the Policy; the Sandbox (no network,
 * read-only root, `/work` only) is the boundary, not the hard-deny patterns. A non-zero exit is a
 * failed result with the output and exit code, never retried; a thrown Sandbox failure is retried by the registry.
 */
export class ShellTool extends BaseTool<Args> {
  readonly name = "shell";
  readonly description =
    "Run a shell command in the session sandbox (working directory /work, no network). Output is capped; commands need user approval.";
  readonly risk: ToolRisk = "high";
  protected readonly schema = schema;

  constructor(
    private readonly sandboxes: ISandboxFactory,
    private readonly outputMaxChars: number = DEFAULT_SHELL_OUTPUT_MAX_CHARS,
  ) {
    super();
  }

  protected async run({ command }: Args, envelope: Envelope): Promise<string> {
    const result = await this.sandboxes.forSession(envelope).exec(command);
    const output = capOutput(render(result), this.outputMaxChars);
    if (result.exitCode === 0) return output;
    throw new ToolError(`${output}\n[exit code ${result.exitCode}]`.trimStart());
  }
}
