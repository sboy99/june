import { expect, test } from "bun:test";

import {
  type Envelope,
  type ISandbox,
  type ISandboxFactory,
  type ITool,
  sandboxFailure,
} from "@june/core";

import {
  FilesListTool,
  FilesReadTool,
  FilesWriteTool,
  MAX_READ_CHARS,
  ToolRegistry,
} from "./index.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };

function stubSandbox(overrides: Partial<ISandbox> = {}): ISandbox {
  const unused = async (): Promise<never> => {
    throw new Error("unused");
  };
  return {
    exec: unused,
    readFile: async () => "content",
    writeFile: unused,
    listDir: async () => [],
    realPath: async (path) => path,
    dispose: async () => {},
    ...overrides,
  };
}

const factory = (sandbox: ISandbox): ISandboxFactory => ({ forSession: () => sandbox });

test("files.read returns the file text", async () => {
  const tool = new FilesReadTool(factory(stubSandbox()));

  expect(await tool.execute({ path: "a.txt" }, envelope)).toEqual({ ok: true, output: "content" });
});

test("files.read cuts a very long file with a marker", async () => {
  const tool = new FilesReadTool(
    factory(stubSandbox({ readFile: async () => "x".repeat(MAX_READ_CHARS + 10) })),
  );

  const result = await tool.execute({ path: "a.txt" }, envelope);

  expect(result.output).toContain("[truncated");
  expect(result.output.length).toBeLessThan(MAX_READ_CHARS + 100);
});

test("bad arguments give a failed result and never throw", async () => {
  const tool = new FilesReadTool(factory(stubSandbox()));

  const result = await tool.execute({ path: 42 }, envelope);

  expect(result.ok).toBe(false);
  expect(result.output).toContain("Invalid arguments for files.read");
});

test("a .. path is refused before any Sandbox call", async () => {
  let touched = false;
  const sandbox = stubSandbox({
    realPath: async (path) => ((touched = true), path),
    readFile: async () => ((touched = true), "secret"),
  });

  const result = await new FilesReadTool(factory(sandbox)).execute(
    { path: "../../etc/passwd" },
    envelope,
  );

  expect(result).toMatchObject({ ok: false });
  expect(touched).toBe(false);
});

test("a symlink that resolves outside /work is refused before the read", async () => {
  let read = false;
  const sandbox = stubSandbox({
    realPath: async () => "/etc",
    readFile: async () => ((read = true), "x"),
  });

  const result = await new FilesListTool(factory(sandbox)).execute({ path: "link" }, envelope);

  expect(result.ok).toBe(false);
  expect(read).toBe(false);
});

test("files.list defaults to /work and marks directories", async () => {
  const sandbox = stubSandbox({
    listDir: async () => [
      { name: "b.txt", kind: "file" },
      { name: "a", kind: "dir" },
    ],
  });

  const result = await new FilesListTool(factory(sandbox)).execute({}, envelope);

  expect(result.output).toBe("a/\nb.txt");
});

const flaky = (
  failures: number,
  risk: ITool["risk"],
  failure: () => Error = () => sandboxFailure("sandbox", "sandbox unavailable"),
): ITool & { calls: number } => {
  const tool = {
    name: "flaky",
    toolset: "test",
    description: "",
    risk,
    parameters: {},
    calls: 0,
    execute: async () => {
      tool.calls += 1;
      if (tool.calls <= failures) throw failure();
      return { ok: true, output: "fine" };
    },
  };
  return tool;
};

test("the registry does not retry an unrelated error, so a tool cannot run twice for it", async () => {
  const tool = flaky(5, "high", () => new Error("disk exploded"));

  const result = await new ToolRegistry([tool]).run(
    { callId: "1", toolName: "flaky", args: {} },
    envelope,
  );

  expect(result.ok).toBe(false);
  expect(result.output).toStartWith("Tool failed:");
  expect(tool.calls).toBe(1);
});

test("a timeout failure is retried once, and the retry is traced as tool.retry", async () => {
  const tool = flaky(1, "low", () => sandboxFailure("timeout", "timed out"));
  const traced: string[] = [];
  const trace = async <T>(name: string, run: () => Promise<T>): Promise<T> => (
    traced.push(name),
    run()
  );

  const result = await new ToolRegistry([tool]).run(
    { callId: "1", toolName: "flaky", args: {} },
    envelope,
    { trace },
  );

  expect(result).toEqual({ ok: true, output: "fine" });
  expect(traced).toEqual(["tool.retry"]);
});

test("the registry retries a sandbox failure once, whatever the tool risk", async () => {
  for (const risk of ["low", "high"] as const) {
    const tool = flaky(1, risk);

    const result = await new ToolRegistry([tool]).run(
      { callId: "1", toolName: "flaky", args: {} },
      envelope,
    );

    expect(result).toEqual({ ok: true, output: "fine" });
    expect(tool.calls).toBe(2);
  }
});

test("the registry gives a failed result with safe text after the retry fails too", async () => {
  const tool = flaky(5, "high");

  const result = await new ToolRegistry([tool]).run(
    { callId: "1", toolName: "flaky", args: {} },
    envelope,
  );

  expect(result.ok).toBe(false);
  expect(result.output).toStartWith("Tool failed:");
  expect(tool.calls).toBe(2);
});

test("the registry reports an unknown tool as a failed result", async () => {
  const result = await new ToolRegistry([]).run(
    { callId: "1", toolName: "nope", args: {} },
    envelope,
  );

  expect(result).toEqual({ ok: false, output: "Unknown tool: nope" });
});

test("files.write says why a write failed, and lets a Sandbox failure through for the registry to retry", async () => {
  const readOnly = stubSandbox({
    writeFile: async () => void (await Promise.reject(new Error("Read-only file system"))),
  });
  const down = stubSandbox({
    writeFile: async () => void (await Promise.reject(sandboxFailure("sandbox", "gone"))),
  });

  const refused = await new FilesWriteTool(factory(readOnly)).execute(
    { path: "a.txt", content: "x" },
    envelope,
  );

  expect(refused).toEqual({
    ok: false,
    output: "Cannot write /work/a.txt: Error: Read-only file system",
  });
  await expect(
    new FilesWriteTool(factory(down)).execute({ path: "a.txt", content: "x" }, envelope),
  ).rejects.toMatchObject({
    name: "SandboxFailure",
  });
});

test("files.write writes inside /work and reports the size", async () => {
  const written: Array<[string, string]> = [];
  const sandbox = stubSandbox({
    writeFile: async (path, content) => void written.push([path, content]),
  });

  const result = await new FilesWriteTool(factory(sandbox)).execute(
    { path: "notes/a.txt", content: "hello" },
    envelope,
  );

  expect(result).toEqual({ ok: true, output: "Wrote 5 characters to /work/notes/a.txt" });
  expect(written).toEqual([["/work/notes/a.txt", "hello"]]);
});

test("files.write refuses a path outside /work and never writes", async () => {
  let wrote = false;
  const sandbox = stubSandbox({
    writeFile: async () => void (wrote = true),
    realPath: async (path) => (path.endsWith("link") ? "/etc" : path),
  });
  const tool = new FilesWriteTool(factory(sandbox));

  const dotdot = await tool.execute({ path: "../etc/x", content: "x" }, envelope);
  const absolute = await tool.execute({ path: "/etc/x", content: "x" }, envelope);
  const symlink = await tool.execute({ path: "link", content: "x" }, envelope);

  expect([dotdot.ok, absolute.ok, symlink.ok]).toEqual([false, false, false]);
  expect(wrote).toBe(false);
});

test("files.write is a high risk tool and rejects bad arguments", async () => {
  const tool = new FilesWriteTool(factory(stubSandbox()));

  expect(tool.risk).toBe("high");
  expect((await tool.execute({ path: "a" }, envelope)).output).toContain(
    "Invalid arguments for files.write",
  );
});
