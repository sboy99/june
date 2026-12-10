import {
  answerApproval,
  ApiError,
  ApiUnreachable,
  createSession,
  deleteAllMemories,
  deleteMemory,
  deleteSchedule,
  listMemories,
  listRuns,
  listSchedules,
  listSkills,
  reviewSkill,
  sendFeedback,
  sendMessage,
  setScheduleStatus,
  showSkill,
} from "./client.ts";
import { formatMemories, resolveMemoryId } from "./memories.ts";
import { formatRuns, formatSchedules, resolveScheduleId } from "./schedules.ts";
import { formatSkillDetail, formatSkills, resolveSkillName } from "./skills.ts";

export interface ReplOptions {
  readonly apiUrl: string;
  /** File holding the current session id. */
  readonly sessionFile: string;
  readonly lines: AsyncIterable<string>;
  readonly print: (text: string) => void;
  /**
   * Asks the person a question and returns their answer, or undefined when nobody can answer
   * (stdin is not a terminal). Without it every Approval is denied.
   */
  readonly ask?: (question: string) => Promise<string | undefined>;
}

const ALLOW_PROMPT = "Allow? [y/N] ";
const ALLOW_ANSWER = "y";
/** Dim, on its own line, so the reply that follows starts clean. */
const DIM_THINKING = "\x1b[2mthinking…\x1b[0m\n";

const EXIT_COMMAND = "/exit";
const NEW_COMMAND = "/new";
const MEMORIES_COMMAND = "/memories";
const FORGET_COMMAND = "/forget";
const FORGET_ALL_ARGUMENT = "all";
const SCHEDULES_COMMAND = "/schedules";
const RUNS_COMMAND = "/runs";
const THUMBS_COMMANDS = { "/up": "thumbs_up", "/down": "thumbs_down" } as const;
const SCHEDULES_USAGE = "Usage: /schedules [pause|resume|delete <id>]\n";
const SKILLS_COMMAND = "/skills";
const SKILL_ACTIONS: readonly string[] = ["show", "promote", "reject", "rollback"];
const SKILLS_USAGE =
  "Usage: /skills [show <name> [version] | promote <name> | reject <name> | rollback <name> [version]]\n";
const NOT_FOUND = 404;

async function readSessionId(path: string): Promise<string | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  const id = (await file.text()).trim();
  return id || undefined;
}

function describe(error: unknown): string {
  if (error instanceof ApiUnreachable)
    return `Cannot reach the June API at ${error.url}. Is it running?`;
  if (error instanceof ApiError) return error.message;
  return "Something went wrong.";
}

const MAX_ARGS_SHOWN = 60;

const MAX_FAILURE_SHOWN = 200;

/** A failed tool's output on one short line, so the person can see why it failed. */
function failureSummary(output: string): string {
  const text = output.replace(/\s+/g, " ").trim();
  return text.length <= MAX_FAILURE_SHOWN ? text : `${text.slice(0, MAX_FAILURE_SHOWN)}...`;
}

/** Redacted args on one short line. */
function argsSummary(args: Record<string, unknown>): string {
  const text = JSON.stringify(args);
  return text.length <= MAX_ARGS_SHOWN ? text : `${text.slice(0, MAX_ARGS_SHOWN)}...`;
}

/** Reads lines, streams each reply to `print`, and keeps the current session id on disk. */
export async function runRepl({
  apiUrl,
  sessionFile,
  lines,
  print,
  ask,
}: ReplOptions): Promise<void> {
  let sessionId = await readSessionId(sessionFile);
  /** The latest Turn this process saw, the one `/up` and `/down` rate. */
  let lastTurn: { readonly sessionId: string; readonly turnId: string } | undefined;

  const startSession = async (): Promise<string> => {
    const id = await createSession(apiUrl);
    await Bun.write(sessionFile, id);
    return id;
  };

  /** Shows what is about to run, asks, and posts the answer while the Turn's stream stays open. */
  const decide = async (
    sessionId: string,
    { approvalId, tool, args }: { approvalId: string; tool: string; args: Record<string, unknown> },
  ): Promise<void> => {
    print(`\n[approval] ${tool} ${argsSummary(args)}\n`);
    const answer = ask ? await ask(ALLOW_PROMPT) : undefined;
    if (answer === undefined) print("[approval] not a terminal, denied\n");
    const allowed = answer?.trim().toLowerCase() === ALLOW_ANSWER;
    await answerApproval(apiUrl, approvalId, sessionId, allowed ? "approve" : "deny");
  };

  const stream = async (content: string, id: string): Promise<void> => {
    for await (const event of sendMessage(apiUrl, id, content)) {
      switch (event.event) {
        case "meta":
          lastTurn = { sessionId: id, turnId: event.data.turnId };
          break;
        case "delta":
          print(event.data.text);
          break;
        case "thinking":
          print(DIM_THINKING);
          break;
        case "approval_required":
          await decide(id, event.data);
          break;
        case "tool_call":
          print(`\n[tool] ${event.data.tool} ${argsSummary(event.data.args)}\n`);
          break;
        case "tool_result":
          print(
            `[tool] ${event.data.ok ? "ok" : `failed: ${failureSummary(event.data.output)}`}\n`,
          );
          break;
        case "error":
          print(`\n[error] ${event.data.message}`);
          break;
        case "done":
          break;
      }
    }
    print("\n");
  };

  const speak = async (content: string): Promise<void> => {
    sessionId ??= await startSession();
    try {
      await stream(content, sessionId);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== NOT_FOUND) throw error;
      sessionId = await startSession();
      await stream(content, sessionId);
    }
  };

  const rate = async (
    kind: (typeof THUMBS_COMMANDS)[keyof typeof THUMBS_COMMANDS],
  ): Promise<void> => {
    if (!lastTurn) {
      print("No reply to rate yet.\n");
      return;
    }
    await sendFeedback(apiUrl, lastTurn.sessionId, lastTurn.turnId, kind);
    print("Thanks for the feedback.\n");
  };

  const forget = async (typedId: string): Promise<void> => {
    if (!typedId) {
      print("Usage: /forget <id> | /forget all\n");
      return;
    }
    if (typedId === FORGET_ALL_ARGUMENT) {
      await deleteAllMemories(apiUrl);
      print("Forgot every memory, and the feedback and mood tracked with them.\n");
      return;
    }
    const memoryId = resolveMemoryId(await listMemories(apiUrl), typedId);
    if (typeof memoryId !== "string") {
      print(`${memoryId.error}\n`);
      return;
    }
    await deleteMemory(apiUrl, memoryId);
    print(`Forgot ${typedId}.\n`);
  };

  const manageSchedule = async (args: string): Promise<void> => {
    if (!args) {
      print(formatSchedules(await listSchedules(apiUrl)));
      return;
    }
    const [action, typedId, ...extra] = args.split(/\s+/);
    if (
      !typedId ||
      extra.length > 0 ||
      (action !== "pause" && action !== "resume" && action !== "delete")
    ) {
      print(SCHEDULES_USAGE);
      return;
    }
    const scheduleId = resolveScheduleId(await listSchedules(apiUrl), typedId);
    if (typeof scheduleId !== "string") {
      print(`${scheduleId.error}\n`);
      return;
    }
    if (action === "delete") {
      await deleteSchedule(apiUrl, scheduleId);
      print(`Deleted ${typedId}.\n`);
      return;
    }
    await setScheduleStatus(apiUrl, scheduleId, action === "pause" ? "paused" : "active");
    print(`${action === "pause" ? "Paused" : "Resumed"} ${typedId}.\n`);
  };

  const manageSkills = async (args: string): Promise<void> => {
    if (!args) {
      print(formatSkills(await listSkills(apiUrl)));
      return;
    }
    const [action, typedName, typedVersion, ...extra] = args.split(/\s+/);
    const version = typedVersion === undefined ? undefined : Number(typedVersion);
    const valid =
      SKILL_ACTIONS.includes(action as string) &&
      typedName &&
      extra.length === 0 &&
      (version === undefined || Number.isInteger(version));
    if (!valid) {
      print(SKILLS_USAGE);
      return;
    }
    const name = resolveSkillName(await listSkills(apiUrl), typedName);
    if (typeof name !== "string") {
      print(`${name.error}\n`);
      return;
    }
    if (action === "show") {
      print(formatSkillDetail(await showSkill(apiUrl, name, version)));
      return;
    }
    await reviewSkill(apiUrl, name, action as "promote" | "reject" | "rollback", version);
    print(`Asked the worker to ${action} ${name}. Run /skills to see the result.\n`);
  };

  const showRuns = async (typedId: string): Promise<void> => {
    if (!typedId) {
      print(formatRuns(await listRuns(apiUrl)));
      return;
    }
    // A deleted Schedule's Runs stay listed, so an id that matches no live Schedule is passed through.
    const scheduleId = resolveScheduleId(await listSchedules(apiUrl), typedId);
    print(
      formatRuns(await listRuns(apiUrl, typeof scheduleId === "string" ? scheduleId : typedId)),
    );
  };

  for await (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line === EXIT_COMMAND) return;
    try {
      if (line === NEW_COMMAND) {
        sessionId = await startSession();
        print("Started a new session.\n");
      } else if (line in THUMBS_COMMANDS) {
        await rate(THUMBS_COMMANDS[line as keyof typeof THUMBS_COMMANDS]);
      } else if (line === MEMORIES_COMMAND) {
        print(formatMemories(await listMemories(apiUrl)));
      } else if (line === FORGET_COMMAND || line.startsWith(`${FORGET_COMMAND} `)) {
        await forget(line.slice(FORGET_COMMAND.length).trim());
      } else if (line === SCHEDULES_COMMAND || line.startsWith(`${SCHEDULES_COMMAND} `)) {
        await manageSchedule(line.slice(SCHEDULES_COMMAND.length).trim());
      } else if (line === SKILLS_COMMAND || line.startsWith(`${SKILLS_COMMAND} `)) {
        await manageSkills(line.slice(SKILLS_COMMAND.length).trim());
      } else if (line === RUNS_COMMAND || line.startsWith(`${RUNS_COMMAND} `)) {
        await showRuns(line.slice(RUNS_COMMAND.length).trim());
      } else {
        await speak(line);
      }
    } catch (error) {
      print(`${describe(error)}\n`);
    }
  }
}
