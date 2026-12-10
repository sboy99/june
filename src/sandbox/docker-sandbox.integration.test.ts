import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BunDockerCli } from "./docker-cli.ts";
import { DockerSandbox } from "./docker-sandbox.ts";
import { runSandboxContract } from "./isandbox.contract.ts";

/** Real containers. Skipped when Docker or the image is absent. Override the image with JUNE_SANDBOX_TEST_IMAGE. */
const IMAGE = process.env.JUNE_SANDBOX_TEST_IMAGE ?? "alpine:3";
const docker = new BunDockerCli();
const dockerReady =
  (await docker.run(["info"])).exitCode === 0 &&
  (await docker.run(["image", "inspect", IMAGE])).exitCode === 0;
const dockerTest = dockerReady ? test : test.skip;
const suffix = `${process.pid}-${Date.now()}`;
const roots: string[] = [];

function open(
  name: string,
  idleMs = 60_000,
): { sandbox: DockerSandbox; name: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "june-it-"));
  roots.push(dir);
  const containerName = `june-it-${name}-${suffix}`;
  const sandbox = new DockerSandbox(
    { containerName, workspaceDir: dir, image: IMAGE, idleMs, cpus: "1", memory: "128m" },
    docker,
  );
  return { sandbox, name: containerName, dir };
}

const exists = async (name: string): Promise<boolean> =>
  (await docker.run(["ps", "-aq", "--filter", `name=^${name}$`])).stdout.trim().length > 0;

afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

if (!dockerReady) {
  console.warn("Docker or image unavailable: skipping DockerSandbox integration tests");
}

let contractCounter = 0;
runSandboxContract(
  "DockerSandbox",
  async () => {
    const { sandbox } = open(`contract${contractCounter++}`);
    return { sandbox, cleanup: () => sandbox.dispose() };
  },
  dockerTest,
);

dockerTest("realPath follows a symlink out of /work", async () => {
  const { sandbox } = open("symlink");
  await sandbox.exec("ln -s /etc /work/link");
  expect(await sandbox.realPath("/work/link/passwd")).toBe("/etc/passwd");
  expect(await sandbox.realPath("/work/missing/x.txt")).toBe("/work/missing/x.txt");
  await sandbox.dispose();
});

dockerTest(
  "has no network access",
  async () => {
    const { sandbox } = open("net");
    try {
      const nics = await sandbox.exec("ls /sys/class/net");
      expect(nics.stdout).not.toContain("eth");
      const fetched = await sandbox.exec("wget -T 2 -q -O- http://1.1.1.1");
      expect(fetched.exitCode).not.toBe(0);
    } finally {
      await sandbox.dispose();
    }
  },
  60_000,
);

dockerTest(
  "root is read-only; writes land only under /work and /tmp",
  async () => {
    const { sandbox } = open("ro");
    try {
      expect((await sandbox.exec("touch /etc/nope")).exitCode).not.toBe(0);
      expect((await sandbox.exec("touch /usr/nope")).exitCode).not.toBe(0);
      expect((await sandbox.exec("touch /tmp/ok")).exitCode).toBe(0);
      expect((await sandbox.exec("touch /work/ok")).exitCode).toBe(0);
    } finally {
      await sandbox.dispose();
    }
  },
  60_000,
);

dockerTest(
  ".june/data/june.db is not visible",
  async () => {
    const { sandbox } = open("db");
    try {
      const found = await sandbox.exec("find / -name 'june.db*' -not -path '/proc/*' 2>/dev/null");
      expect(found.stdout.trim()).toBe("");
      expect((await sandbox.exec("test -e /data")).exitCode).not.toBe(0);
    } finally {
      await sandbox.dispose();
    }
  },
  60_000,
);

dockerTest(
  "container is created on first use, reused, and removed when idle",
  async () => {
    const { sandbox, name } = open("idle", 500);
    try {
      expect(await exists(name)).toBe(false);
      await sandbox.exec("echo 1 > /tmp/marker");
      expect(await exists(name)).toBe(true);
      expect((await sandbox.exec("cat /tmp/marker")).stdout.trim()).toBe("1");
      await Bun.sleep(1500);
      expect(await exists(name)).toBe(false);
    } finally {
      await sandbox.dispose();
    }
  },
  60_000,
);

dockerTest(
  "workspace files survive container removal",
  async () => {
    const { sandbox, name } = open("keep");
    await sandbox.writeFile("/work/keep.txt", "kept");
    await sandbox.dispose();
    expect(await exists(name)).toBe(false);
    expect(await Bun.file(join(roots.at(-1)!, "keep.txt")).text()).toBe("kept");
    expect(await sandbox.readFile("/work/keep.txt")).toBe("kept");
    await sandbox.dispose();
  },
  60_000,
);

dockerTest(
  "a timed-out command is killed with its container",
  async () => {
    const { sandbox, name } = open("timeout");
    const result = await sandbox.exec("sleep 30", { timeoutMs: 500 });
    expect(result.exitCode).toBe(124);
    expect(await exists(name)).toBe(false);
  },
  60_000,
);
