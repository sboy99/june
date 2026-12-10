import { stat } from "node:fs/promises";

import type { TokenAuth } from "@june/inbound";

const GROUP_AND_OTHER_BITS = 0o077;

/**
 * The API token the CLI sends: `JUNE_API_TOKEN`, else the first line of `tokenFile`, which must be mode 600.
 * Undefined when neither exists (the API is open on loopback until a token is created).
 */
export async function readApiToken(
  env: Readonly<Record<string, string | undefined>>,
  tokenFile: string,
): Promise<string | undefined> {
  if (env.JUNE_API_TOKEN) return env.JUNE_API_TOKEN;
  const info = await stat(tokenFile).catch(() => undefined);
  if (!info) return undefined;
  if (info.mode & GROUP_AND_OTHER_BITS) {
    throw new Error(`The token file ${tokenFile} must be mode 600 (run chmod 600 on it).`);
  }
  const text = await Bun.file(tokenFile).text();
  return text.split("\n")[0]?.trim() || undefined;
}

export interface TokenCommandDeps {
  readonly auth: TokenAuth;
  /** The configured user every token maps to. */
  readonly userId: string;
  readonly print: (text: string) => void;
}

const USAGE = "Usage: june token create | june token revoke <id>\n";

/** `june token create` and `june token revoke <id>`. Returns the process exit code. */
export async function runTokenCommand(
  args: readonly string[],
  { auth, userId, print }: TokenCommandDeps,
): Promise<number> {
  const [subcommand, id] = args;
  if (subcommand === "create") {
    const created = await auth.create(userId);
    print(`Token ${created.id} created. Copy it now, it is not shown again:\n${created.token}\n`);
    return 0;
  }
  if (subcommand === "revoke" && id) {
    if (await auth.revoke(id)) {
      print(`Token ${id} revoked.\n`);
      return 0;
    }
    print(`No active token ${id}.\n`);
    return 1;
  }
  print(USAGE);
  return 1;
}
