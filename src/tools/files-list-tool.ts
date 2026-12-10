import type { Envelope, ISandboxFactory, ToolRisk } from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { TOOLSET } from "./toolsets.ts";
import { resolveWorkPath } from "./work-path.ts";

const schema = z.object({
  path: z
    .string()
    .min(1)
    .default(".")
    .describe("Directory path, relative to /work or absolute under /work"),
});
type Args = z.infer<typeof schema>;

export class FilesListTool extends BaseTool<Args> {
  readonly name = "files.list";
  readonly description =
    "List the files and directories in a directory of the session workspace (/work).";
  readonly risk: ToolRisk = "low";
  readonly toolset = TOOLSET.files;
  protected readonly schema = schema;

  constructor(private readonly sandboxes: ISandboxFactory) {
    super();
  }

  protected async run({ path }: Args, envelope: Envelope): Promise<string> {
    const sandbox = this.sandboxes.forSession(envelope);
    const entries = await sandbox.listDir(await resolveWorkPath(sandbox, path));
    if (entries.length === 0) return "(empty directory)";
    return [...entries]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => (entry.kind === "dir" ? `${entry.name}/` : entry.name))
      .join("\n");
  }
}
