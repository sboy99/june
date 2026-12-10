import { expect, test } from "bun:test";

import { FakeSandbox } from "./fake-sandbox.ts";
import { CONTRACT_EXEC_SCRIPT, runSandboxContract } from "./isandbox.contract.ts";

runSandboxContract("FakeSandbox", async () => ({
  sandbox: new FakeSandbox({ script: CONTRACT_EXEC_SCRIPT }),
  cleanup: async () => {},
}));

test("FakeSandbox refuses writes outside /work and /tmp like a read-only root", async () => {
  const sb = new FakeSandbox();
  await expect(sb.writeFile("/etc/passwd", "x")).rejects.toThrow();
  await sb.writeFile("/tmp/ok", "x");
});

test("FakeSandbox answers unscripted commands with exit 127 and records every call", async () => {
  const sb = new FakeSandbox();
  const result = await sb.exec("whoami");
  expect(result.exitCode).toBe(127);
  expect(sb.commands).toEqual(["whoami"]);
});

test("FakeSandbox accepts a scripted function for a command", async () => {
  const sb = new FakeSandbox({
    script: { date: () => ({ exitCode: 0, stdout: "now", stderr: "" }) },
  });
  expect((await sb.exec("date")).stdout).toBe("now");
});

test("FakeSandbox collapses .. so a write cannot leave /work", async () => {
  const sb = new FakeSandbox();
  await expect(sb.writeFile("/work/../etc/x", "x")).rejects.toThrow();
});

test("FakeSandbox starts with seeded files", async () => {
  const sb = new FakeSandbox({ files: { "/work/seed.txt": "s" } });
  expect(await sb.readFile("seed.txt")).toBe("s");
});
