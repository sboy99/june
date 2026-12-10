import { isSandboxFailure, safeErrorText } from "@june/core";
import type { Envelope, ISandboxFactory, ToolRisk } from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { ToolError } from "./tool-error.ts";
import { TOOLSET } from "./toolsets.ts";
import { resolveWorkPath } from "./work-path.ts";

const schema = z.object({
  path: z.string().min(1).describe("File path, relative to /work or absolute under /work"),
  content: z.string().describe("Full text of the file; an existing file is replaced"),
});
type Args = z.infer<typeof schema>;

/** Writes a text file in the session workspace. The Grant asks for Approval before it runs. */
export class FilesWriteTool extends BaseTool<Args> {
  readonly name = "files.write";
  readonly description =
    "Write a text file in the session workspace (/work). Needs the user's approval.";
  readonly risk: ToolRisk = "high";
  readonly toolset = TOOLSET.files;
  protected readonly schema = schema;

  constructor(private readonly sandboxes: ISandboxFactory) {
    super();
  }

  protected async run({ path, content }: Args, envelope: Envelope): Promise<string> {
    const sandbox = this.sandboxes.forSession(envelope);
    const target = await resolveWorkPath(sandbox, path);
    try {
      await sandbox.writeFile(target, content);
    } catch (error) {
      // A Sandbox failure is the registry's to retry. Any other failure goes back to the model as
      // class and message; the result is redacted before it is stored, streamed or traced.
      if (isSandboxFailure(error)) throw error;
      throw new ToolError(`Cannot write ${target}: ${safeErrorText(error)}`);
    }
    return `Wrote ${content.length} characters to ${target}`;
  }
}
