import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@june/core";
import { BunDockerCli, DockerSandbox } from "@june/sandbox";
import { ShellTool } from "@june/tools";

/** Real container. Skipped when Docker or the image is absent. */
const IMAGE = process.env.JUNE_SANDBOX_TEST_IMAGE ?? "alpine:3";
const docker = new BunDockerCli();
const dockerReady =
  (await docker.run(["info"])).exitCode === 0 &&
  (await docker.run(["image", "inspect", IMAGE])).exitCode === 0;
const dockerTest = dockerReady ? test : test.skip;
const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };

dockerTest(
  "a shell command that reaches for the network fails inside the Sandbox",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "june-shell-"));
    const sandbox = new DockerSandbox(
      {
        containerName: `june-shell-${process.pid}-${Date.now()}`,
        workspaceDir: dir,
        image: IMAGE,
        idleMs: 60_000,
        cpus: "1",
        memory: "128m",
      },
      docker,
    );
    try {
      const tool = new ShellTool({ forSession: () => sandbox });

      const outcome = await tool.execute({ command: "wget -T 2 -q -O- http://1.1.1.1" }, envelope);

      expect(outcome.ok).toBe(false);
      expect(outcome.output).toContain("[exit code");
    } finally {
      await sandbox.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);
