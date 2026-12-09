// CLI entry point: a thin SSE client with no collaborators, so no composition root.
import { createInterface } from "node:readline";
import { loadConfig } from "@june/config";
import { runRepl } from "./repl.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";

const { cliSessionFile } = loadConfig();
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
