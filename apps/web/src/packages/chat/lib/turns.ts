import type { Attachment } from "@june/contracts/threads";
import type { ShownCall } from "./live-calls.ts";
import { createStopSwitch, type StopSwitch } from "./stop-switch.ts";

/** One message sent from this page and June's answer to it, as far as it has arrived. */
export type Turn = {
  /** The client's id for it, until the stored messages stand in for it. */
  readonly id: string;
  readonly text: string;
  readonly attachments?: readonly Attachment[] | undefined;
  readonly sentAt: string;
  readonly status: "sending" | "streaming" | "done" | "failed" | "stopped";
  /** The server's id for the Turn, once it has acknowledged the message. */
  readonly traceId?: string;
  readonly reply: string;
  readonly calls: readonly ShownCall[];
  readonly repliedAt?: string;
  /** What June warned of while answering. */
  readonly warnings: readonly Warning[];
  /** Why it ended short: it failed, or the user stopped it. */
  readonly failure?: Failure;
  /** Carries a press of Stop to the run. */
  readonly stop: StopSwitch;
  /** When a Stop last failed to reach June. */
  readonly stopLostAt?: string;
};

/** A Turn as plain data, which is all the log reads of it. */
export type TurnState = Omit<Turn, "stop">;

export type Warning = { readonly message: string; readonly at: string };

export type Failure = {
  readonly message: string;
  readonly at: string;
  /** June was not heard to have the message, so it is sent again under the same key. */
  readonly unsent: boolean;
};

export const isBusy = (turn: Pick<Turn, "status">) =>
  turn.status === "sending" || turn.status === "streaming";

export function newTurn(text: string, attachments?: readonly Attachment[], id = newId()): Turn {
  return {
    id,
    text,
    attachments,
    sentAt: new Date().toISOString(),
    status: "sending",
    reply: "",
    calls: [],
    warnings: [],
    stop: createStopSwitch(),
  };
}

// Not `randomUUID`, which a page served over plain HTTP from another machine does not have.
const newId = () => `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
