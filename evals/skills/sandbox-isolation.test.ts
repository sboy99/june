import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import { createDockerSandboxes } from "@app/api/shared/sandboxes.ts";
import { loadConfig } from "@june/config";
import { BunDockerCli } from "@june/sandbox";

// Exit criterion 10: the Sandbox cannot see `.june/skills` or `june.db`. ADR-0003 holds because only
// `workspaces/` is mounted. Two checks: the default layout never puts either under the workspace root (always
// runs), and a real container started from that layout cannot find either file (runs where Docker and the image exist).

const IMAGE = process.env.JUNE_SANDBOX_TEST_IMAGE ?? "alpine:3";
const docker = new BunDockerCli();
const dockerReady =
  (await docker.run(["info"])).exitCode === 0 &&
  (await docker.run(["image", "inspect", IMAGE])).exitCode === 0;
const dockerTest = dockerReady ? test : test.skip;
const suffix = `${process.pid}-${Date.now()}`;
const homes: string[] = [];
afterAll(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true });
});

const inside = (parent: string, child: string): boolean => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"));
};

test("criterion 10: with the default layout neither the Skills repo nor june.db is under the mounted workspace root", () => {
  for (const home of ["./.june", "/srv/june"]) {
    const config = loadConfig({ JUNE_HOME: home });

    expect(inside(config.workspaceRoot, config.skillsDir)).toBe(false);
    expect(inside(config.workspaceRoot, config.dbPath)).toBe(false);
    // A Session mounts only its own directory, which is below the root; the root cannot reach back up either.
    expect(inside(config.skillsDir, config.workspaceRoot)).toBe(false);
  }
});

dockerTest(
  "criterion 10: a real Sandbox finds neither a SKILL.md nor a june.db anywhere in its filesystem",
  async () => {
    const config = loadConfig({
      JUNE_HOME: mkdtempSync(join(tmpdir(), "june-home-")),
      JUNE_SANDBOX_IMAGE: IMAGE,
    });
    homes.push(config.home);
    mkdirSync(join(config.skillsDir, "local", "weekly"), { recursive: true });
    writeFileSync(join(config.skillsDir, "local", "weekly", "SKILL.md"), "secret procedure");
    mkdirSync(join(config.home, "data"), { recursive: true });
    writeFileSync(config.dbPath, "sqlite");
    // The app's own factory: its `--user` is what lets the Sandbox write its workspace on Linux.
    const factory = createDockerSandboxes(config, () => {});
    const sandbox = factory.forSession({
      userId: "local",
      sessionId: `iso${suffix.replaceAll("-", "")}`,
      traceId: "t",
      principal: "user",
    });
    try {
      await sandbox.writeFile("/work/probe.md", "control");
      const control = await sandbox.exec("find / -name probe.md -not -path '/proc/*' 2>/dev/null");
      const hidden = await sandbox.exec(
        "find / \\( -name SKILL.md -o -name june.db -o -name .june \\) -not -path '/proc/*' 2>/dev/null",
      );
      const direct = await sandbox.exec(
        `cat ${config.dbPath} ${join(config.skillsDir, "local", "weekly", "SKILL.md")}`,
      );

      expect(control.stdout).toContain("/work/probe.md");
      expect(hidden.stdout.trim()).toBe("");
      expect(direct.exitCode).not.toBe(0);
      expect(direct.stdout).not.toContain("secret procedure");
    } finally {
      await factory.disposeAll();
    }
  },
  90_000,
);
