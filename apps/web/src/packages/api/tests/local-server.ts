import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The repo root: the API reads SOUL.md and its prompts from the working directory. */
const ROOT = fileURLToPath(new URL("../../../../../..", import.meta.url));
const BOOT_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

export interface LocalServer {
  readonly baseUrl: string;
  readonly token: string;
  stop(): void;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** The real API and worker on the offline model, with a fresh June home and one API token. Needs `bun`. */
export async function startLocalServer(): Promise<LocalServer> {
  const home = mkdtempSync(join(tmpdir(), "june-contract-"));
  const port = await freePort();
  // Only these variables, and no `.env`, so a developer's settings cannot change the run.
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    SQLITE_LIB_PATH: process.env.SQLITE_LIB_PATH,
    JUNE_HOME: home,
    JUNE_FAKE_MODEL: "1",
    JUNE_RATE_LIMIT_BURST: "1000",
    JUNE_RATE_LIMIT_PER_MIN: "1000",
    PORT: String(port),
    LOG_LEVEL: "error",
  };
  const created = execFileSync("bun", ["--no-env-file", "apps/cli/main.ts", "token", "create"], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  const token = /june_[\w-]+/.exec(created)?.[0];
  if (!token) throw new Error("`june token create` printed no token");

  const server = spawn("bun", ["--no-env-file", "apps/api/main.ts"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  server.stderr.on("data", (chunk) => {
    errors += chunk;
  });
  // The worker carries out the Runs.
  const worker = spawn("bun", ["--no-env-file", "apps/worker/main.ts"], {
    cwd: ROOT,
    env,
    stdio: "ignore",
  });
  const stop = () => {
    worker.kill();
    server.kill();
    rmSync(home, { recursive: true, force: true });
  };

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline && server.exitCode === null) {
    const ready = await fetch(`${baseUrl}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return { baseUrl, token, stop };
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  stop();
  throw new Error(`the API did not start: ${errors}`);
}
