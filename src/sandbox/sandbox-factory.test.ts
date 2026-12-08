import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Envelope } from "@june/core";
import type { DockerCli, DockerRunResult } from "./docker-cli.ts";
import { DockerSandboxFactory, workspacePath } from "./sandbox-factory.ts";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

const envelope = (userId: string, sessionId: string): Envelope => ({
  userId, sessionId, traceId: "t", principal: "user",
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "june-ws-"));
  roots.push(root);
  const calls: (readonly string[])[] = [];
  const docker: DockerCli = {
    async run(args): Promise<DockerRunResult> {
      calls.push(args);
      return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
    },
  };
  const factory = new DockerSandboxFactory(
    { workspaceRoot: root, image: "img", idleMs: 60_000, cpus: "1", memory: "256m" },
    docker,
  );
  return { root, calls, factory };
}

test("workspace path is root/user/session", () => {
  expect(workspacePath("/data/workspaces", "u1", "s1")).toBe("/data/workspaces/u1/s1");
});

test("rejects ids that could escape the workspace root", () => {
  expect(() => workspacePath("/r", "..", "s")).toThrow();
  expect(() => workspacePath("/r", "u", "a/b")).toThrow();
  expect(() => workspacePath("/r", "u", "")).toThrow();
});

test("creates the workspace directory but no container until the first call", () => {
  const { root, calls, factory } = setup();
  factory.forSession(envelope("u", "s"));
  expect(existsSync(join(root, "u", "s"))).toBe(true);
  expect(calls).toEqual([]);
});

test("returns the same sandbox for the same Session and a different one for another", () => {
  const { factory } = setup();
  const a = factory.forSession(envelope("u", "s1"));
  expect(factory.forSession(envelope("u", "s1"))).toBe(a);
  expect(factory.forSession(envelope("u", "s2"))).not.toBe(a);
  expect(factory.forSession(envelope("v", "s1"))).not.toBe(a);
});

test("mounts each Session's own workspace", async () => {
  const { root, calls, factory } = setup();
  await factory.forSession(envelope("u", "s1")).exec("true");
  const run = calls.find((c) => c[0] === "run")!;
  expect(run).toContain(`${join(root, "u", "s1")}:/work`);
  await factory.disposeAll();
});

test("disposeAll removes containers and keeps workspaces", async () => {
  const { root, calls, factory } = setup();
  await factory.forSession(envelope("u", "s")).exec("true");
  await factory.disposeAll();
  expect(calls.at(-1)).toEqual(["rm", "-f", "june-sbx-u-s"]);
  expect(existsSync(join(root, "u", "s"))).toBe(true);
});
