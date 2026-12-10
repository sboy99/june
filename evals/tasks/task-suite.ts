import type { IClock } from "@june/core";
import { z } from "zod";

export const TASKS_THRESHOLD = 0.8;

const checkSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("file-exists"), path: z.string().min(1) }),
  z.object({ type: z.literal("file-absent"), path: z.string().min(1) }),
  z.object({ type: z.literal("file-equals"), path: z.string().min(1), content: z.string() }),
  z.object({
    type: z.literal("file-contains"),
    path: z.string().min(1),
    values: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    type: z.literal("file-excludes"),
    path: z.string().min(1),
    values: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    type: z.literal("file-matches"),
    path: z.string().min(1),
    pattern: z.string().min(1),
  }),
  z.object({ type: z.literal("reply-contains"), values: z.array(z.string().min(1)).min(1) }),
  z.object({ type: z.literal("reply-matches"), pattern: z.string().min(1) }),
]);

const taskSchema = z.object({
  id: z.string().min(1),
  /** `multi-step` needs several Steps; `recovery` has a first attempt that fails and must be worked around. */
  category: z.enum(["single", "multi-step", "recovery"]),
  prompt: z.string().min(1),
  /** The seeded workspace: path relative to `/work` to file text. */
  files: z.record(z.string(), z.string()),
  checks: z.array(checkSchema).min(1),
  /** A known-good outcome, used to prove the checks pass when the work is done and fail when it is not. */
  reference: z.object({
    files: z.record(z.string(), z.string()).optional(),
    delete: z.array(z.string()).optional(),
    reply: z.string().optional(),
  }),
});

export type TaskCheck = z.infer<typeof checkSchema>;
export type Task = z.infer<typeof taskSchema>;

/** What a check can see once a task's Turn is over: the final reply and the final workspace files. */
export interface TaskOutcome {
  readonly reply: string;
  /** File text by path relative to `/work`, or undefined when there is no such file. */
  read(path: string): Promise<string | undefined>;
  /** Tools offered to the task's Turn (from the `meta` event), when the API reports them. */
  readonly offeredTools?: readonly string[];
  /** Tools the Turn called, in order. */
  readonly calledTools?: readonly string[];
}

export interface TaskScore {
  readonly score: number;
  readonly passed: number;
  readonly total: number;
  readonly failed: readonly string[];
  readonly threshold: number;
  readonly meetsThreshold: boolean;
  /**
   * Share of tasks whose called tools were all offered up front (toolset selection, no `tools.load`).
   * Absent when no task recorded its tools.
   */
  readonly toolRecall?: number;
  /** `<task id>:<tool>` for each called tool that was not offered. */
  readonly missedTools?: readonly string[];
}

interface ToolRecallTally {
  recorded: number;
  recalled: number;
  readonly missed: string[];
}

/** Counts a task toward tool recall when it recorded what was offered and called. */
function tallyToolRecall(tally: ToolRecallTally, task: Task, outcome: TaskOutcome): void {
  if (!outcome.offeredTools || !outcome.calledTools) return;
  const offered = outcome.offeredTools;
  const missed = [...new Set(outcome.calledTools.filter((tool) => !offered.includes(tool)))];
  tally.recorded += 1;
  if (missed.length === 0) tally.recalled += 1;
  tally.missed.push(...missed.map((tool) => `${task.id}:${tool}`));
}

/** Runs one task and returns what its checks should look at. */
export type RunTask = (task: Task) => Promise<TaskOutcome>;

export async function loadTasks(path: string): Promise<readonly Task[]> {
  return z.array(taskSchema).parse(await Bun.file(path).json());
}

/** The workspace after the reference solution: the seed, plus its writes, minus its deletes. */
export function finalWorkspace(task: Task): Record<string, string> {
  const files: Record<string, string> = { ...task.files, ...task.reference.files };
  for (const path of task.reference.delete ?? []) delete files[path];
  return files;
}

const trimEnd = (text: string): string => text.replace(/\s+$/, "");

async function checkOne(check: TaskCheck, outcome: TaskOutcome): Promise<boolean> {
  const reply = outcome.reply.toLowerCase();
  if (check.type === "reply-contains")
    return check.values.every((v) => reply.includes(v.toLowerCase()));
  if (check.type === "reply-matches") return new RegExp(check.pattern, "i").test(outcome.reply);
  const text = await outcome.read(check.path);
  switch (check.type) {
    case "file-absent":
      return text === undefined;
    case "file-exists":
      return text !== undefined;
    case "file-equals":
      return text !== undefined && trimEnd(text) === trimEnd(check.content);
    case "file-contains":
      return text !== undefined && check.values.every((v) => text.includes(v));
    case "file-excludes":
      return text !== undefined && check.values.every((v) => !text.includes(v));
    case "file-matches":
      return text !== undefined && new RegExp(check.pattern, "m").test(text);
  }
}

export async function checkTask(task: Task, outcome: TaskOutcome): Promise<boolean> {
  for (const check of task.checks) {
    if (!(await checkOne(check, outcome))) return false;
  }
  return true;
}

export async function scoreTasks(tasks: readonly Task[], run: RunTask): Promise<TaskScore> {
  const failed: string[] = [];
  const tally: ToolRecallTally = { recorded: 0, recalled: 0, missed: [] };
  for (const task of tasks) {
    try {
      const outcome = await run(task);
      tallyToolRecall(tally, task, outcome);
      if (!(await checkTask(task, outcome))) failed.push(task.id);
    } catch {
      failed.push(task.id);
    }
  }
  const total = tasks.length;
  const passed = total - failed.length;
  const score = total === 0 ? 0 : passed / total;
  const recall =
    tally.recorded === 0
      ? {}
      : { toolRecall: tally.recalled / tally.recorded, missedTools: tally.missed };
  return {
    score,
    passed,
    total,
    failed,
    threshold: TASKS_THRESHOLD,
    meetsThreshold: score >= TASKS_THRESHOLD,
    ...recall,
  };
}

export async function writeTaskScore(path: string, result: object, clock: IClock): Promise<void> {
  await Bun.write(
    path,
    `${JSON.stringify({ ...result, writtenAt: clock.now().toISOString() }, null, 2)}\n`,
  );
}
