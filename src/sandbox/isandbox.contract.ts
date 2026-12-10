import { afterEach, expect, test } from "bun:test";

import type { ISandbox } from "@june/core";

export interface ContractSubject {
  readonly sandbox: ISandbox;
  readonly cleanup: () => Promise<void>;
}

/** Commands the contract runs through `exec`. FakeSandbox is scripted with these results. */
export const CONTRACT_EXEC_SCRIPT = {
  "echo hello": { exitCode: 0, stdout: "hello\n", stderr: "" },
  "exit 3": { exitCode: 3, stdout: "", stderr: "" },
  pwd: { exitCode: 0, stdout: "/work\n", stderr: "" },
} as const;

/** Behavior every ISandbox must show. Call it from a test file, once per implementation. */
export function runSandboxContract(
  label: string,
  make: () => Promise<ContractSubject>,
  register: typeof test = test,
): void {
  const open: ContractSubject[] = [];
  const subject = async (): Promise<ISandbox> => {
    const s = await make();
    open.push(s);
    return s.sandbox;
  };
  afterEach(async () => {
    await Promise.all(open.splice(0).map((s) => s.cleanup()));
  });

  register(`${label}: reads back what it wrote`, async () => {
    const sb = await subject();
    await sb.writeFile("/work/a.txt", "héllo\nworld");
    expect(await sb.readFile("/work/a.txt")).toBe("héllo\nworld");
  });

  register(`${label}: creates missing parent directories on write`, async () => {
    const sb = await subject();
    await sb.writeFile("/work/deep/er/b.txt", "x");
    expect(await sb.readFile("/work/deep/er/b.txt")).toBe("x");
  });

  register(`${label}: resolves relative paths under /work`, async () => {
    const sb = await subject();
    await sb.writeFile("rel.txt", "r");
    expect(await sb.readFile("/work/rel.txt")).toBe("r");
  });

  register(`${label}: rejects reading a missing file`, async () => {
    const sb = await subject();
    await expect(sb.readFile("/work/missing.txt")).rejects.toThrow();
  });

  register(`${label}: lists files and directories`, async () => {
    const sb = await subject();
    await sb.writeFile("/work/f.txt", "1");
    await sb.writeFile("/work/sub/g.txt", "2");
    const entries = [...(await sb.listDir("/work"))].sort((a, b) => a.name.localeCompare(b.name));
    expect(entries).toEqual([
      { name: "f.txt", kind: "file" },
      { name: "sub", kind: "dir" },
    ]);
  });

  register(`${label}: rejects listing a missing directory`, async () => {
    const sb = await subject();
    await expect(sb.listDir("/work/nope")).rejects.toThrow();
  });

  register(`${label}: realPath resolves relative paths and .. under /work`, async () => {
    const sb = await subject();
    expect(await sb.realPath("a/../b.txt")).toBe("/work/b.txt");
    expect(await sb.realPath("/work/../etc")).toBe("/etc");
  });

  register(`${label}: exec returns stdout and a zero exit code`, async () => {
    const sb = await subject();
    expect(await sb.exec("echo hello")).toEqual({ exitCode: 0, stdout: "hello\n", stderr: "" });
  });

  register(`${label}: exec reports a non-zero exit code`, async () => {
    const sb = await subject();
    expect((await sb.exec("exit 3")).exitCode).toBe(3);
  });

  register(`${label}: exec runs in /work by default`, async () => {
    const sb = await subject();
    expect((await sb.exec("pwd")).stdout).toBe("/work\n");
  });

  register(`${label}: dispose can be called twice`, async () => {
    const sb = await subject();
    await sb.dispose();
    await sb.dispose();
  });
}
