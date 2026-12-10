import { expect, test } from "bun:test";
import { join } from "node:path";

// Exit criterion 11: dependency-cruiser passes over the real tree, including `only-worker-wires-skills`
// (the api and cli never import `src/skills`). The rule itself is proven against fixtures in test/depcruise.test.ts.
const root = join(import.meta.dir, "..", "..");
const CRUISE_TIMEOUT_MS = 120_000;

test(
  "criterion 11: dependency-cruiser reports no violation over src, apps and evals",
  async () => {
    const proc = Bun.spawn(["bun", "run", "depcruise"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);

    expect(await proc.exited, `${out}${err}`).toBe(0);
  },
  CRUISE_TIMEOUT_MS,
);
