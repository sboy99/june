import type { Envelope, ISandboxFactory, ToolRisk } from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { TOOLSET } from "./toolsets.ts";
import { resolveWorkPath } from "./work-path.ts";

/** Longest file text handed to the model; the rest is cut with a marker. */
export const MAX_READ_CHARS = 65_536;

const schema = z.object({
  path: z.string().min(1).describe("File path, relative to /work or absolute under /work"),
});
type Args = z.infer<typeof schema>;

export class FilesReadTool extends BaseTool<Args> {
  readonly name = "files.read";
  readonly description = "Read a text file from the session workspace (/work).";
  readonly risk: ToolRisk = "low";
  readonly toolset = TOOLSET.files;
  protected readonly schema = schema;

  constructor(private readonly sandboxes: ISandboxFactory) {
    super();
  }

  protected async run({ path }: Args, envelope: Envelope): Promise<string> {
    const sandbox = this.sandboxes.forSession(envelope);
    const text = await sandbox.readFile(await resolveWorkPath(sandbox, path));
    if (text.length <= MAX_READ_CHARS) return text;
    return `${text.slice(0, MAX_READ_CHARS)}\n[truncated: file longer than ${MAX_READ_CHARS} characters]`;
  }
}
