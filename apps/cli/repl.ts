import type { ApiClient } from "./client.ts";
import { ApiError } from "./errors.ts";
import { formatMemories, resolveMemoryId } from "./memories.ts";
import { parseInput, parseScheduleArgs, parseSkillArgs, type Rating } from "./repl-input.ts";
import { argsSummary, describeError, DIM_THINKING, failureSummary } from "./repl-render.ts";
import { formatRuns, formatSchedules, resolveScheduleId } from "./schedules.ts";
import { formatSkillDetail, formatSkills, resolveSkillName } from "./skills.ts";

export interface ReplOptions {
  readonly client: ApiClient;
  /** File holding the current session id. */
  readonly sessionFile: string;
  readonly print: (text: string) => void;
  /**
   * Asks the person a question and returns their answer, or undefined when nobody can answer
   * (stdin is not a terminal). Without it every Approval is denied.
   */
  readonly ask?: (question: string) => Promise<string | undefined>;
}

const ALLOW_PROMPT = "Allow? [y/N] ";
const ALLOW_ANSWER = "y";
const FORGET_ALL_ARGUMENT = "all";
const SCHEDULES_USAGE = "Usage: /schedules [pause|resume|delete <id>]\n";
const SKILLS_USAGE =
  "Usage: /skills [show <name> [version] | promote <name> | reject <name> | rollback <name> [version]]\n";
const NOT_FOUND = 404;

interface TurnRef {
  readonly sessionId: string;
  readonly turnId: string;
}

/** Reads lines, streams each reply to `print`, and keeps the current session id on disk. */
export class Repl {
  private readonly client: ApiClient;
  private readonly sessionFile: string;
  private readonly print: (text: string) => void;
  private readonly ask: ReplOptions["ask"];
  private sessionId: string | undefined;
  /** The latest Turn this process saw, the one `/up` and `/down` rate. */
  private lastTurn: TurnRef | undefined;

  constructor({ client, sessionFile, print, ask }: ReplOptions) {
    this.client = client;
    this.sessionFile = sessionFile;
    this.print = print;
    this.ask = ask;
  }

  /** Handles each line until `/exit` or the lines end. A failing line prints its error and the loop goes on. */
  public async run(lines: AsyncIterable<string>): Promise<void> {
    this.sessionId = await this.readSessionId();
    for await (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const input = parseInput(line);
      if (input.kind === "exit") return;
      try {
        await this.handle(input);
      } catch (error) {
        this.print(`${describeError(error)}\n`);
      }
    }
  }

  private async handle(input: ReturnType<typeof parseInput>): Promise<void> {
    switch (input.kind) {
      case "new":
        this.sessionId = await this.startSession();
        this.print("Started a new session.\n");
        return;
      case "rate":
        return this.rate(input.rating);
      case "memories":
        this.print(formatMemories(await this.client.listMemories()));
        return;
      case "forget":
        return this.forget(input.argument);
      case "schedules":
        return this.manageSchedule(input.argument);
      case "skills":
        return this.manageSkills(input.argument);
      case "runs":
        return this.showRuns(input.argument);
      case "say":
        return this.speak(input.content);
      case "exit":
        return;
    }
  }

  private async readSessionId(): Promise<string | undefined> {
    const file = Bun.file(this.sessionFile);
    if (!(await file.exists())) return undefined;
    const id = (await file.text()).trim();
    return id || undefined;
  }

  private async startSession(): Promise<string> {
    const id = await this.client.createSession();
    await Bun.write(this.sessionFile, id);
    return id;
  }

  /** Shows what is about to run, asks, and posts the answer while the Turn's stream stays open. */
  private async decide(
    sessionId: string,
    { approvalId, tool, args }: { approvalId: string; tool: string; args: Record<string, unknown> },
  ): Promise<void> {
    this.print(`\n[approval] ${tool} ${argsSummary(args)}\n`);
    const answer = this.ask ? await this.ask(ALLOW_PROMPT) : undefined;
    if (answer === undefined) this.print("[approval] not a terminal, denied\n");
    const allowed = answer?.trim().toLowerCase() === ALLOW_ANSWER;
    await this.client.answerApproval(approvalId, sessionId, allowed ? "approve" : "deny");
  }

  private async stream(content: string, id: string): Promise<void> {
    for await (const event of this.client.sendMessage(id, content)) {
      switch (event.event) {
        case "meta":
          this.lastTurn = { sessionId: id, turnId: event.data.turnId };
          break;
        case "delta":
          this.print(event.data.text);
          break;
        case "thinking":
          this.print(DIM_THINKING);
          break;
        case "approval_required":
          await this.decide(id, event.data);
          break;
        case "tool_call":
          this.print(`\n[tool] ${event.data.tool} ${argsSummary(event.data.args)}\n`);
          break;
        case "tool_result":
          this.print(
            `[tool] ${event.data.ok ? "ok" : `failed: ${failureSummary(event.data.output)}`}\n`,
          );
          break;
        case "error":
          this.print(`\n[error] ${event.data.message}`);
          break;
        case "done":
          break;
      }
    }
    this.print("\n");
  }

  private async speak(content: string): Promise<void> {
    this.sessionId ??= await this.startSession();
    try {
      await this.stream(content, this.sessionId);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== NOT_FOUND) throw error;
      this.sessionId = await this.startSession();
      await this.stream(content, this.sessionId);
    }
  }

  private async rate(kind: Rating): Promise<void> {
    if (!this.lastTurn) {
      this.print("No reply to rate yet.\n");
      return;
    }
    await this.client.sendFeedback(this.lastTurn.sessionId, this.lastTurn.turnId, kind);
    this.print("Thanks for the feedback.\n");
  }

  private async forget(typedId: string): Promise<void> {
    if (!typedId) {
      this.print("Usage: /forget <id> | /forget all\n");
      return;
    }
    if (typedId === FORGET_ALL_ARGUMENT) {
      await this.client.deleteAllMemories();
      this.print("Forgot every memory, and the feedback and mood tracked with them.\n");
      return;
    }
    const memoryId = resolveMemoryId(await this.client.listMemories(), typedId);
    if (typeof memoryId !== "string") {
      this.print(`${memoryId.error}\n`);
      return;
    }
    await this.client.deleteMemory(memoryId);
    this.print(`Forgot ${typedId}.\n`);
  }

  private async manageSchedule(args: string): Promise<void> {
    if (!args) {
      this.print(formatSchedules(await this.client.listSchedules()));
      return;
    }
    const parsed = parseScheduleArgs(args);
    if (!parsed) {
      this.print(SCHEDULES_USAGE);
      return;
    }
    const { action, typedId } = parsed;
    const scheduleId = resolveScheduleId(await this.client.listSchedules(), typedId);
    if (typeof scheduleId !== "string") {
      this.print(`${scheduleId.error}\n`);
      return;
    }
    if (action === "delete") {
      await this.client.deleteSchedule(scheduleId);
      this.print(`Deleted ${typedId}.\n`);
      return;
    }
    await this.client.setScheduleStatus(scheduleId, action === "pause" ? "paused" : "active");
    this.print(`${action === "pause" ? "Paused" : "Resumed"} ${typedId}.\n`);
  }

  private async manageSkills(args: string): Promise<void> {
    if (!args) {
      this.print(formatSkills(await this.client.listSkills()));
      return;
    }
    const parsed = parseSkillArgs(args);
    if (!parsed) {
      this.print(SKILLS_USAGE);
      return;
    }
    const { action, typedName, version } = parsed;
    const name = resolveSkillName(await this.client.listSkills(), typedName);
    if (typeof name !== "string") {
      this.print(`${name.error}\n`);
      return;
    }
    if (action === "show") {
      this.print(formatSkillDetail(await this.client.showSkill(name, version)));
      return;
    }
    await this.client.reviewSkill(name, action, version);
    this.print(`Asked the worker to ${action} ${name}. Run /skills to see the result.\n`);
  }

  private async showRuns(typedId: string): Promise<void> {
    if (!typedId) {
      this.print(formatRuns(await this.client.listRuns()));
      return;
    }
    // A deleted Schedule's Runs stay listed, so an id that matches no live Schedule is passed through.
    const scheduleId = resolveScheduleId(await this.client.listSchedules(), typedId);
    this.print(
      formatRuns(await this.client.listRuns(typeof scheduleId === "string" ? scheduleId : typedId)),
    );
  }
}

export interface RunReplOptions extends ReplOptions {
  readonly lines: AsyncIterable<string>;
}

/** Entry point: runs a `Repl` over `lines` until `/exit` or the lines end. */
export async function runRepl({ lines, ...options }: RunReplOptions): Promise<void> {
  await new Repl(options).run(lines);
}
