// Hard Eval (S1b exit 2): a bad config stops startup with a ConfigError that lists every bad variable.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SecretStore, systemProbes, validateStartup } from "@june/config";
import { ConfigError } from "@june/errors";

const BAD_ENV = {
  PORT: "not-a-port",
  JUNE_LLM_BASE_URL: "not a url",
  JUNE_EMBED_DIM: "zero",
  JUNE_MEMORY_TOKENS: "-5",
  JUNE_LOOP_MAX_STEPS: "0",
  JUNE_FAKE_MODEL: "maybe",
};
const BAD_NAMES = [
  "PORT",
  "JUNE_LLM_BASE_URL",
  "JUNE_EMBED_DIM",
  "JUNE_MEMORY_TOKENS",
  "JUNE_LOOP_MAX_STEPS",
  "JUNE_FAKE_MODEL",
];

test("validateStartup throws one ConfigError naming every bad variable, and no value", async () => {
  const error = await validateStartup({
    env: BAD_ENV,
    secrets: new SecretStore(BAD_ENV),
    probes: systemProbes,
  }).then(
    () => undefined,
    (e: unknown) => e,
  );

  expect(error).toBeInstanceOf(ConfigError);
  const { variables, message } = error as ConfigError;
  expect(variables).toEqual(expect.arrayContaining(BAD_NAMES));
  for (const value of Object.values(BAD_ENV)) expect(message).not.toContain(value);
});

async function startAndWait(
  entry: string,
  env: Record<string, string>,
): Promise<{ code: number; stderr: string }> {
  const home = mkdtempSync(join(tmpdir(), "june-config-eval-"));
  try {
    const proc = Bun.spawn(["bun", "run", entry], {
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", JUNE_HOME: home, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    return { code, stderr };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

for (const entry of ["apps/api/main.ts", "apps/worker/main.ts"]) {
  test(`${entry} refuses to start on a bad config and names every bad variable`, async () => {
    const { code, stderr } = await startAndWait(entry, BAD_ENV);

    expect(code).not.toBe(0);
    expect(stderr).toContain("ConfigError");
    for (const name of BAD_NAMES) expect(stderr).toContain(name);
  });
}
