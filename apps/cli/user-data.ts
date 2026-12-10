import type { DeleteSummary } from "./client.ts";

export interface UserDataCommandDeps {
  /** The configured user; sent as the delete confirmation. */
  readonly userId: string;
  readonly print: (text: string) => void;
  readonly writeFile: (path: string, text: string) => Promise<void>;
  readonly exportData: () => Promise<string>;
  readonly deleteData: (userId: string) => Promise<DeleteSummary>;
}

const USAGE = "Usage: june export [--out <file>] | june delete --yes\n";
const DELETE_REFUSAL =
  "This deletes everything june holds about you. Run `june delete --yes` to go ahead.\n";

/** `june export [--out file]` and `june delete --yes`. Returns the process exit code. */
export async function runUserDataCommand(
  command: "export" | "delete",
  args: readonly string[],
  deps: UserDataCommandDeps,
): Promise<number> {
  try {
    return command === "export" ? await runExport(args, deps) : await runDelete(args, deps);
  } catch (error) {
    deps.print(`${error instanceof Error ? error.message : "The request failed."}\n`);
    return 1;
  }
}

async function runExport(
  args: readonly string[],
  { print, writeFile, exportData }: UserDataCommandDeps,
): Promise<number> {
  const outIndex = args.indexOf("--out");
  const path = outIndex === -1 ? undefined : args[outIndex + 1];
  if (outIndex !== -1 && !path) {
    print(USAGE);
    return 1;
  }
  const text = `${(await exportData()).trimEnd()}\n`;
  if (path === undefined) {
    print(text);
    return 0;
  }
  await writeFile(path, text);
  print(`Export written to ${path}\n`);
  return 0;
}

async function runDelete(
  args: readonly string[],
  { userId, print, deleteData }: UserDataCommandDeps,
): Promise<number> {
  if (!args.includes("--yes")) {
    print(DELETE_REFUSAL);
    return 1;
  }
  const { counts, auditRowsTombstoned } = await deleteData(userId);
  const lines = Object.entries(counts).map(([source, removed]) => `  ${source}: ${removed}`);
  print(
    `Deleted everything held for ${userId}:\n${lines.join("\n")}\n${auditRowsTombstoned} audit rows were tombstoned and kept without your id.\n`,
  );
  print("Log lines outside june.db are not touched; see deploy/ for log retention.\n");
  return 0;
}
