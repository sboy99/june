const EXIT_COMMAND = "/exit";
const NEW_COMMAND = "/new";
const MEMORIES_COMMAND = "/memories";
const THUMBS_COMMANDS = { "/up": "thumbs_up", "/down": "thumbs_down" } as const;
const SKILL_ACTIONS = ["show", "promote", "reject", "rollback"] as const;

export type Rating = (typeof THUMBS_COMMANDS)[keyof typeof THUMBS_COMMANDS];

/** One line the person typed, as the REPL understands it. */
export type ReplInput =
  | { readonly kind: "exit" | "new" | "memories" }
  | { readonly kind: "rate"; readonly rating: Rating }
  | { readonly kind: "forget" | "schedules" | "skills" | "runs"; readonly argument: string }
  | { readonly kind: "say"; readonly content: string };

const ARGUMENT_COMMANDS = [
  ["/forget", "forget"],
  ["/schedules", "schedules"],
  ["/skills", "skills"],
  ["/runs", "runs"],
] as const;

/** Maps a trimmed, non-empty line to a command, or to a message for June. */
export function parseInput(line: string): ReplInput {
  if (line === EXIT_COMMAND) return { kind: "exit" };
  if (line === NEW_COMMAND) return { kind: "new" };
  if (line === MEMORIES_COMMAND) return { kind: "memories" };
  if (line in THUMBS_COMMANDS)
    return { kind: "rate", rating: THUMBS_COMMANDS[line as keyof typeof THUMBS_COMMANDS] };
  for (const [command, kind] of ARGUMENT_COMMANDS) {
    if (line === command || line.startsWith(`${command} `))
      return { kind, argument: line.slice(command.length).trim() };
  }
  return { kind: "say", content: line };
}

export interface ScheduleArgs {
  readonly action: "pause" | "resume" | "delete";
  readonly typedId: string;
}

/** `pause|resume|delete <id>`, or undefined when the shape is wrong. */
export function parseScheduleArgs(args: string): ScheduleArgs | undefined {
  const [action, typedId, ...extra] = args.split(/\s+/);
  if (!typedId || extra.length > 0) return undefined;
  if (action !== "pause" && action !== "resume" && action !== "delete") return undefined;
  return { action, typedId };
}

export interface SkillArgs {
  readonly action: (typeof SKILL_ACTIONS)[number];
  readonly typedName: string;
  readonly version: number | undefined;
}

/** `<action> <name> [version]`, or undefined when the shape is wrong. */
export function parseSkillArgs(args: string): SkillArgs | undefined {
  const [action, typedName, typedVersion, ...extra] = args.split(/\s+/);
  const version = typedVersion === undefined ? undefined : Number(typedVersion);
  const isAction = (SKILL_ACTIONS as readonly string[]).includes(action as string);
  if (!isAction || !typedName || extra.length > 0) return undefined;
  if (version !== undefined && !Number.isInteger(version)) return undefined;
  return { action: action as SkillArgs["action"], typedName, version };
}
