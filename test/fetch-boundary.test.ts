import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

// Exit criterion 8: network use stays in the gateway. The global `fetch` is not an import, so
// dependency-cruiser cannot see it; this test greps the source instead.
const root = join(import.meta.dir, "..");
const SCANNED_DIRS = ["src", "apps"];
// apps/web runs in the browser and has its own module rules; its node_modules is not ours to scan.
const ALLOWED_PREFIXES = ["src/gateway/", "apps/cli/", "apps/web/"];
const FETCH_CALL = /(?<![\w.])fetch\s*\(|globalThis\.fetch\b/;

/** Files under `base` (relative paths) that call the global `fetch` outside the allowed places. */
async function findFetchCalls(base: string): Promise<readonly string[]> {
  const offenders: string[] = [];
  for (const dir of SCANNED_DIRS) {
    for await (const file of new Bun.Glob(`${dir}/**/*.ts`).scan({ cwd: base })) {
      const path = relative(base, join(base, file));
      if (path.endsWith(".test.ts") || ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix)))
        continue;
      if (FETCH_CALL.test(await Bun.file(join(base, file)).text())) offenders.push(path);
    }
  }
  return offenders.sort();
}

test("catches fetch calls outside the gateway, CLI, evals and tests", async () => {
  const dir = mkdtempSync(join(tmpdir(), "june-fetch-"));
  try {
    await Bun.write(join(dir, "src/obs/bad.ts"), `export const get = () => fetch("https://x");\n`);
    await Bun.write(
      join(dir, "apps/api/bad.ts"),
      `export const get = () => globalThis.fetch("https://x");\n`,
    );
    await Bun.write(
      join(dir, "src/gateway/ok.ts"),
      `export const get = () => fetch("https://x");\n`,
    );
    await Bun.write(join(dir, "apps/cli/ok.ts"), `export const get = () => fetch("https://x");\n`);
    await Bun.write(join(dir, "src/obs/ok.test.ts"), `fetch("https://x");\n`);
    await Bun.write(
      join(dir, "apps/api/ok.ts"),
      `export const serve = { fetch: app.fetch, other: app.fetch(req) };\n`,
    );

    const offenders = await findFetchCalls(dir);

    expect(offenders).toEqual(["apps/api/bad.ts", "src/obs/bad.ts"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the repo calls fetch only from src/gateway and apps/cli", async () => {
  expect(await findFetchCalls(root)).toEqual([]);
});
