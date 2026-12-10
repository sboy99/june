// Restores the newest (or a named) june.db snapshot. See docs/operations.md.
// Usage: bun run restore [--db <path>] [--snapshot <file>]
import { dirname, join } from "node:path";

import { loadConfig } from "@june/config";
import { latestSnapshot, restoreSnapshot } from "@june/store";

function argument(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
}

const dbPath = argument("--db") ?? loadConfig().dbPath;
const snapshot = argument("--snapshot") ?? latestSnapshot(join(dirname(dbPath), "snapshots"));
if (!snapshot) {
  process.stderr.write(`No snapshot found beside ${dbPath}.\n`);
  process.exit(1);
}
try {
  restoreSnapshot(snapshot, dbPath);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
process.stdout.write(
  `Restored ${snapshot} to ${dbPath}. Opening it applies any newer migrations.\n`,
);
