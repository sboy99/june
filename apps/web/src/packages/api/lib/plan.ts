import type { AskWords } from "@june/contracts/ask-words";
import type { Memory } from "@june/contracts/memory";
import type { ScheduleCreateRequest } from "@june/contracts/schedules";
import type { ToolVerdict } from "@june/contracts/tool-calls";

/** Gate 2's decision on a call, with what June asks when it is `ask`. */
export type Gate =
  | { readonly gate2: Exclude<ToolVerdict, "ask">; readonly ask?: never }
  /** June asks this before the call, which runs only once approved. */
  | { readonly gate2: "ask"; readonly ask: AskWords };

/** A call a gate denies never runs. */
export type PlannedTool = Gate & {
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly output: string;
  readonly durationMs: number;
  /** The call ran and failed. */
  readonly failed?: boolean;
  /** What the call changes, in words. */
  readonly writes?: string;
  /** Makes the change, when the call has run. */
  readonly apply?: () => void;
};

/** A call June makes only once the user approves it. */
export interface PlannedAsk {
  readonly tool: string;
  readonly args: { readonly verb: string; readonly target: string; readonly scope: string };
  readonly output: string;
  readonly apply: () => void;
  readonly approvedReply: string;
  readonly deniedReply: string;
}

export interface Plan {
  readonly tools: readonly PlannedTool[];
  readonly reply: string;
  readonly warn?: string;
  readonly ask?: PlannedAsk;
}

/** What the commands can see, and what they can change. */
export interface World {
  readonly random: () => number;
  readonly now: () => number;
  readonly memories: readonly Memory[];
  remember(content: string): void;
  forget(ids: readonly string[]): void;
  schedule(input: ScheduleCreateRequest): void;
}

/** Null when the message is not the command's. `text` is lower case; `message` is as sent. */
export type Command = (text: string, world: World, message: string) => Plan | null;
