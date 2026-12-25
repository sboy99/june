/**
 * What an ask is about, as the question a client puts: "Delete depot-cache/* (3 routes)?". Said by
 * June's API and by the web app's fake.
 */
export interface AskWords {
  readonly verb?: string;
  readonly target?: string;
  readonly scope?: string;
}

type Args = Readonly<Record<string, unknown>>;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;

/** Nothing without a target: half a question would hide the arguments a client shows instead. */
function words(verb: string, target: string | undefined, scope?: string): AskWords {
  if (!target) return {};
  return scope ? { verb, target, scope } : { verb, target };
}

const named = (kind: string, name: unknown) => {
  const value = text(name);
  return value ? `${kind} ${value}` : undefined;
};

function cronjobWords({ action, id, prompt, cron, timezone }: Args): AskWords {
  if (action === "list") return words("List", "your Schedules");
  if (action === "delete") return words("Delete", named("Schedule", id));
  const when = text(cron);
  if (action !== "create" || !when) return {};
  return words("Schedule", text(prompt), `(${when}, ${text(timezone) ?? "UTC"})`);
}

const SKILL_VERBS: Readonly<Record<string, string>> = {
  show: "Show",
  rollback: "Roll back",
  deactivate: "Deactivate",
};

function skillWords({ action, name, version }: Args): AskWords {
  if (action === "list") return words("List", "your Skills");
  const verb = SKILL_VERBS[String(action)];
  if (!verb) return {};
  const back = action === "rollback" && typeof version === "number";
  return words(verb, named("Skill", name), back ? `(to version ${version})` : undefined);
}

/** By tool name: only the built-in tools, whose arguments' meaning is known. */
const BY_TOOL: ReadonlyMap<string, (args: Args) => AskWords> = new Map([
  ["shell", ({ command }: Args) => words("Run", text(command), "(in the sandbox)")],
  ["files.write", ({ path }: Args) => words("Write", text(path), "(replaces any file there)")],
  [
    "browser",
    ({ url, click }: Args) => {
      const selector = text(click);
      return words("Open", text(url), selector ? `(and click ${selector})` : undefined);
    },
  ],
  ["cronjob", cronjobWords],
  ["skill_manage", skillWords],
]);

/** The words for a call, from its stored arguments. Empty when they cannot be put honestly. */
export function askWords(tool: string, args: Args): AskWords {
  return BY_TOOL.get(tool)?.(args) ?? {};
}
