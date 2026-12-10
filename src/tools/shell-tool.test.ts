import { expect, test } from "bun:test";

import {
  type Envelope,
  type ExecResult,
  type ISandbox,
  type ISandboxFactory,
  sandboxFailure,
} from "@june/core";

import { ShellTool, ToolRegistry } from "./index.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };

function sandboxWithExec(exec: ISandbox["exec"]): ISandboxFactory {
  const unused = async (): Promise<never> => {
    throw new Error("unused");
  };
  const sandbox: ISandbox = {
    exec,
    readFile: unused,
    writeFile: unused,
    listDir: unused,
    realPath: unused,
    dispose: async () => {},
  };
  return { forSession: () => sandbox };
}

const result = (exitCode: number, stdout = "", stderr = ""): ExecResult => ({
  exitCode,
  stdout,
  stderr,
});

test("shell runs the command in the Session's Sandbox and returns stdout", async () => {
  const seen: string[] = [];
  const tool = new ShellTool(
    sandboxWithExec(async (command) => (seen.push(command), result(0, "hi\n"))),
  );

  const outcome = await tool.execute({ command: "echo hi" }, envelope);

  expect(outcome).toEqual({ ok: true, output: "hi\n" });
  expect(seen).toEqual(["echo hi"]);
  expect(tool.risk).toBe("high");
});

test("shell shows stderr and fails with the exit code on a non-zero exit", async () => {
  const tool = new ShellTool(sandboxWithExec(async () => result(3, "", "boom")));

  expect(await tool.execute({ command: "x" }, envelope)).toEqual({
    ok: false,
    output: "[stderr]\nboom\n[exit code 3]",
  });
});

test("a failing command is not retried by the registry", async () => {
  let runs = 0;
  const tool = new ShellTool(sandboxWithExec(async () => ((runs += 1), result(1))));

  await new ToolRegistry([tool]).run(
    { callId: "1", toolName: "shell", args: { command: "false" } },
    envelope,
  );

  expect(runs).toBe(1);
});

test("a thrown Sandbox failure is retried once", async () => {
  let attempts = 0;
  const tool = new ShellTool(
    sandboxWithExec(async () => {
      attempts += 1;
      if (attempts === 1) throw sandboxFailure("sandbox", "container gone");
      return result(0, "ok");
    }),
  );

  const outcome = await new ToolRegistry([tool]).run(
    { callId: "1", toolName: "shell", args: { command: "true" } },
    envelope,
  );

  expect(outcome).toEqual({ ok: true, output: "ok" });
  expect(attempts).toBe(2);
});

test("shell cuts long output at the cap and says so", async () => {
  const tool = new ShellTool(
    sandboxWithExec(async () => result(0, "a".repeat(100))),
    40,
  );

  const outcome = await tool.execute({ command: "yes" }, envelope);

  expect(outcome.output.startsWith("a".repeat(40))).toBe(true);
  expect(outcome.output).toContain("[output truncated: 60 more characters not shown]");
  expect(outcome.output).not.toContain("a".repeat(41));
});

test("shell rejects a missing command without touching the Sandbox", async () => {
  let touched = false;
  const tool = new ShellTool(sandboxWithExec(async () => ((touched = true), result(0))));

  const outcome = await tool.execute({}, envelope);

  expect(outcome.ok).toBe(false);
  expect(touched).toBe(false);
});
