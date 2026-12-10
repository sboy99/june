import { expect, test } from "bun:test";

import { sandboxFailure } from "@june/core";

import type { DockerCli, DockerRunOptions, DockerRunResult } from "./docker-cli.ts";
import { DockerSandbox, type DockerSandboxOptions } from "./docker-sandbox.ts";

class RecordingDocker implements DockerCli {
  readonly calls: (readonly string[])[] = [];
  public async run(args: readonly string[], _opts?: DockerRunOptions): Promise<DockerRunResult> {
    this.calls.push(args);
    return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
  }
  public count(verb: string): number {
    return this.calls.filter((c) => c[0] === verb).length;
  }
}

const options = (over: Partial<DockerSandboxOptions> = {}): DockerSandboxOptions => ({
  containerName: "june-sbx-u-s",
  workspaceDir: "/host/ws/u/s",
  image: "june-sandbox:latest",
  idleMs: 60_000,
  cpus: "1",
  memory: "512m",
  ...over,
});
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test("creates no container until the first use", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options(), docker);
  expect(docker.calls).toEqual([]);
  await sb.dispose();
  expect(docker.calls).toEqual([]);
});

test("starts the container locked down with the workspace at /work", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options(), docker);
  await sb.exec("true");
  await sb.dispose();

  const run = docker.calls.find((c) => c[0] === "run");
  expect(run).toBeDefined();
  const args = run!.join(" ");
  expect(args).toContain("--network=none");
  expect(args).toContain("--read-only");
  expect(args).toContain("--tmpfs /tmp");
  expect(args).toContain("--cpus 1");
  expect(args).toContain("--memory 512m");
  expect(args).toContain("--cap-drop=ALL");
  expect(args).toContain("-v /host/ws/u/s:/work");
  expect(args).not.toContain("june.db");
  expect(args).not.toContain("--runtime");
});

test("passes the configured runtime and user", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options({ runtime: "runsc", user: "1000:1000" }), docker);
  await sb.exec("true");
  await sb.dispose();
  const args = docker.calls.find((c) => c[0] === "run")!.join(" ");
  expect(args).toContain("--runtime=runsc");
  expect(args).toContain("--user 1000:1000");
});

test("reuses one container across calls", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options(), docker);
  await Promise.all([sb.exec("a"), sb.exec("b")]);
  await sb.writeFile("/work/x", "1");
  expect(docker.count("run")).toBe(1);
  await sb.dispose();
});

test("removes the container after the idle timeout and recreates it on next use", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options({ idleMs: 20 }), docker);
  await sb.exec("a");
  await sleep(80);
  expect(docker.calls.some((c) => c[0] === "rm" && c.includes("june-sbx-u-s"))).toBe(true);

  await sb.exec("b");
  expect(docker.count("run")).toBe(2);
  await sb.dispose();
});

test("activity resets the idle timer", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options({ idleMs: 60 }), docker);
  await sb.exec("a");
  await sleep(40);
  await sb.exec("b");
  await sleep(40);
  expect(docker.count("rm")).toBe(1); // only the pre-start cleanup
  await sb.dispose();
});

test("dispose removes a running container", async () => {
  const docker = new RecordingDocker();
  const sb = new DockerSandbox(options(), docker);
  await sb.exec("a");
  await sb.dispose();
  expect(docker.calls.at(-1)).toEqual(["rm", "-f", "june-sbx-u-s"]);
});

test("a failed start surfaces an error and is retried on the next use", async () => {
  let fail = true;
  const docker: DockerCli = {
    async run(args) {
      const bad = fail && args[0] === "run";
      return {
        exitCode: bad ? 125 : 0,
        stdout: "",
        stderr: bad ? "no such image" : "",
        timedOut: false,
      };
    },
  };
  const sb = new DockerSandbox(options(), docker);
  await expect(sb.exec("a")).rejects.toThrow(/no such image/);
  fail = false;
  expect((await sb.exec("a")).exitCode).toBe(0);
  await sb.dispose();
});

test("a failed start is a SandboxFailure, so the tool runtime may retry it", async () => {
  const docker: DockerCli = {
    async run(args) {
      const bad = args[0] === "run";
      return {
        exitCode: bad ? 125 : 0,
        stdout: "",
        stderr: bad ? "no such image" : "",
        timedOut: false,
      };
    },
  };
  const sb = new DockerSandbox(options(), docker);

  await expect(sb.exec("a")).rejects.toMatchObject({ name: "SandboxFailure" });
});

test("a timed-out file operation is a timeout SandboxFailure", async () => {
  const docker: DockerCli = {
    async run(args) {
      return {
        exitCode: args[0] === "exec" ? 124 : 0,
        stdout: "",
        stderr: "",
        timedOut: args[0] === "exec",
      };
    },
  };
  const sb = new DockerSandbox(options(), docker);

  await expect(sb.readFile("a.txt")).rejects.toMatchObject({
    name: "SandboxFailure",
    kind: "timeout",
  });
  await sb.dispose();
});

test("an idle-removal failure is reported through warn with a safe description, not swallowed", async () => {
  const warnings: string[] = [];
  let removing = false;
  const docker: DockerCli = {
    async run(args) {
      if (args[0] === "rm" && removing) throw new Error("docker daemon gone sk-test-SECRET");
      return { exitCode: 0, stdout: "", stderr: "", timedOut: false };
    },
  };
  const sb = new DockerSandbox(options({ idleMs: 5, warn: (m) => warnings.push(m) }), docker);
  await sb.exec("a");
  removing = true;
  await sleep(40);

  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("Error");
});

test("a timed-out exec removes the container and reports exit 124", async () => {
  const docker = new RecordingDocker();
  const original = docker.run.bind(docker);
  docker.run = async (args, opts) => {
    if (args[0] === "exec") {
      docker.calls.push(args);
      return { exitCode: 124, stdout: "", stderr: "", timedOut: true };
    }
    return original(args, opts);
  };
  const sb = new DockerSandbox(options(), docker);
  const result = await sb.exec("sleep 99", { timeoutMs: 10 });
  expect(result.exitCode).toBe(124);
  expect(docker.calls.at(-1)).toEqual(["rm", "-f", "june-sbx-u-s"]);
});
