import { mkdirSync, realpathSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

import type { ServerEvent } from "@app/cli/client.ts";
import { workspacePath } from "@june/sandbox";

import type { RunTask, Task } from "./task-suite.ts";

/** The API calls a task needs. The live run binds them to the CLI client; tests bind them to an in-process app. */
export interface TaskApi {
  createSession(): Promise<string>;
  sendMessage(sessionId: string, content: string): AsyncIterable<ServerEvent>;
  answerApproval(
    sessionId: string,
    approvalId: string,
    decision: "approve" | "deny",
  ): Promise<void>;
}

/** Where a Session's workspace files live, seen from the harness. */
export interface TaskWorkspaces {
  seed(sessionId: string, files: Readonly<Record<string, string>>): Promise<void>;
  read(sessionId: string, path: string): Promise<string | undefined>;
}

/**
 * Runs each task in a fresh Session: seeds the workspace, sends the prompt, grants every Approval
 * (so tasks can write files and run commands), and hands back the reply and the final workspace.
 */
export function createTaskRunner(api: TaskApi, workspaces: TaskWorkspaces): RunTask {
  return async (task: Task) => {
    const sessionId = await api.createSession();
    await workspaces.seed(sessionId, task.files);
    let reply = "";
    let offeredTools: readonly string[] | undefined;
    const calledTools: string[] = [];
    for await (const event of api.sendMessage(sessionId, task.prompt)) {
      if (event.event === "meta") offeredTools = event.data.tools;
      else if (event.event === "tool_call") calledTools.push(event.data.tool);
      else if (event.event === "delta") reply += event.data.text;
      else if (event.event === "approval_required")
        await api.answerApproval(sessionId, event.data.approvalId, "approve");
      else if (event.event === "error") throw new Error(`Turn failed: ${event.data.code}`);
    }
    // Tool recall: whether what the task needed was offered without `tools.load`.
    const tools = offeredTools ? { offeredTools, calledTools } : {};
    return { reply, read: (path) => workspaces.read(sessionId, path), ...tools };
  };
}

function insideDir(dir: string, target: string): boolean {
  return target === dir || target.startsWith(`${dir}${sep}`);
}

/** The real Sandbox workspaces: `<root>/<user_id>/<session_id>/` on the host, mounted at `/work`. */
export function hostWorkspaces(workspaceRoot: string, userId: string): TaskWorkspaces {
  const target = (sessionId: string, path: string): string => {
    const dir = resolve(workspacePath(workspaceRoot, userId, sessionId));
    const full = resolve(dir, path);
    if (!insideDir(dir, full)) throw new Error(`Path escapes the workspace: ${path}`);
    return full;
  };
  return {
    async seed(sessionId, files) {
      mkdirSync(workspacePath(workspaceRoot, userId, sessionId), { recursive: true });
      for (const [path, content] of Object.entries(files)) {
        const full = target(sessionId, path);
        mkdirSync(dirname(full), { recursive: true });
        await Bun.write(full, content);
      }
    },
    async read(sessionId, path) {
      let full: string;
      try {
        full = target(sessionId, path);
        // A symlink the agent made inside the container must not lead the check outside the workspace.
        if (
          !insideDir(
            realpathSync(workspacePath(workspaceRoot, userId, sessionId)),
            realpathSync(full),
          )
        )
          return undefined;
      } catch {
        return undefined;
      }
      const file = Bun.file(full);
      return (await file.exists()) ? file.text() : undefined;
    },
  };
}
