// CLI entry point: a thin SSE client with no collaborators, so no composition root.
import { createInterface } from "node:readline";
import { join } from "node:path";
import { loadConfig } from "@june/config";
import { TokenAuth } from "@june/inbound";
import { SystemClock, UlidGenerator } from "@june/platform";
import { JuneDb, SqliteApiTokenRepository } from "@june/store";
import { useApiToken } from "./client.ts";
import { runRepl } from "./repl.ts";
import { readApiToken, runTokenCommand } from "./token.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";

const { cliSessionFile, dbPath, home, userId } = loadConfig();
const TOKEN_FILE_NAME = "api-token";

// `june token create|revoke` works on the database directly: the API may already refuse unauthenticated calls.
if (process.argv[2] === "token") {
  const db = JuneDb.open(dbPath);
  const clock = new SystemClock();
  const auth = new TokenAuth(new SqliteApiTokenRepository(db), new UlidGenerator(clock), clock);
  const code = await runTokenCommand(process.argv.slice(3), { auth, userId, print: (text) => process.stdout.write(text) });
  db.close();
  process.exit(code);
}

try {
  useApiToken(await readApiToken(process.env, join(home, TOKEN_FILE_NAME)));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "Cannot read the API token."}\n`);
  process.exit(1);
}
const apiUrl = process.env.JUNE_API_URL ?? DEFAULT_API_URL;
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });

async function* promptLines(): AsyncGenerator<string> {
  rl.prompt();
  for await (const line of rl) {
    yield line;
    rl.prompt();
  }
}

// With no terminal nobody can answer, so every Approval is denied at once.
const ask = (question: string): Promise<string | undefined> =>
  process.stdin.isTTY ? new Promise((resolve) => rl.question(question, resolve)) : Promise.resolve(undefined);

await runRepl({
  apiUrl,
  sessionFile: cliSessionFile,
  lines: promptLines(),
  print: (text) => process.stdout.write(text),
  ask,
});
rl.close();
