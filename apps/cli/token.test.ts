import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock, fakeIds } from "@june/core";
import { TokenAuth } from "@june/inbound";
import { JuneDb, SqliteApiTokenRepository } from "@june/store";

import { readApiToken, runTokenCommand } from "./token.ts";

const dirs: string[] = [];
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const db of dbs.splice(0)) db.close();
});

function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const auth = new TokenAuth(new SqliteApiTokenRepository(db), fakeIds("tok"), fakeClock(0));
  const out: string[] = [];
  const run = (args: readonly string[]) =>
    runTokenCommand(args, { auth, userId: "u1", print: (text) => out.push(text) });
  return { auth, db, out, run };
}

test("token create prints a working plaintext token once and stores only its hash", async () => {
  const { auth, db, out, run } = setup();

  const code = await run(["create"]);

  const printed = out.join("");
  const token = /june_[A-Za-z0-9_-]+/.exec(printed)?.[0] ?? "";
  expect(code).toBe(0);
  expect(printed).toContain("tok-1");
  expect(await auth.authenticate(`Bearer ${token}`)).toEqual({ ok: true, userId: "u1" });
  const rows = JSON.stringify(db.all("SELECT * FROM api_tokens"));
  expect(rows).not.toContain(token);
});

test("token revoke revokes by id, and an unknown or already revoked id fails", async () => {
  const { auth, out, run } = setup();
  const { id, token } = await auth.create("u1");

  const first = await run(["revoke", id]);
  const again = await run(["revoke", id]);
  const unknown = await run(["revoke", "nope"]);

  expect([first, again, unknown]).toEqual([0, 1, 1]);
  expect((await auth.authenticate(`Bearer ${token}`)).ok).toBe(false);
  expect(out.join("")).toContain("No active token");
});

test("token with no or an unknown subcommand prints usage and fails", async () => {
  const { out, run } = setup();

  expect([await run([]), await run(["revoke"]), await run(["bogus"])]).toEqual([1, 1, 1]);
  expect(out.join("")).toContain("Usage");
});

function tokenFile(mode: number): string {
  const dir = mkdtempSync(join(tmpdir(), "june-token-"));
  dirs.push(dir);
  const file = join(dir, "api-token");
  writeFileSync(file, "june_filetoken\n");
  chmodSync(file, mode);
  return file;
}

test("the CLI token comes from JUNE_API_TOKEN first, then a mode-600 file", async () => {
  const file = tokenFile(0o600);

  expect(await readApiToken({ JUNE_API_TOKEN: "june_env" }, file)).toBe("june_env");
  expect(await readApiToken({}, file)).toBe("june_filetoken");
  expect(await readApiToken({}, join(tmpdir(), "june-no-such-token-file"))).toBeUndefined();
});

test("a token file readable by others is refused, naming the file but not the token", async () => {
  const file = tokenFile(0o644);

  const error = await readApiToken({}, file).catch((e: unknown) => e);

  expect(String(error)).toContain("mode 600");
  expect(String(error)).not.toContain("june_filetoken");
});
