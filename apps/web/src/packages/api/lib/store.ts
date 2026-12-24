import type { SessionId } from "@june/contracts/ids";
import {
  type Message,
  type Thread,
  type ThreadState,
  titleOf,
  UNTITLED,
} from "@june/contracts/threads";
import { JuneError } from "../errors.ts";
import { byPosition } from "./page.ts";

export interface ThreadRecord extends Thread {
  /** Oldest first. */
  readonly messages: readonly Message[];
  readonly state?: ThreadState;
}

/** The fake's threads. Every change replaces the records it touches. */
export interface ThreadStore {
  has(id: string): boolean;
  /** Last activity first. */
  list(): readonly ThreadRecord[];
  get(id: SessionId): ThreadRecord;
  add(record: ThreadRecord): void;
  /** The thread reads `failed` while its last message is an error. */
  append(id: SessionId, message: Message): void;
  setToolCalls(id: SessionId, messageId: string, toolCalls: Message["toolCalls"]): void;
}

export function createThreadStore(
  seeded: readonly ThreadRecord[],
  /** Told of each message stored or changed. */
  onStored: (id: SessionId, message?: Message) => void = () => {},
): ThreadStore {
  let records = seeded;

  const get = (id: SessionId): ThreadRecord => {
    const record = records.find((thread) => thread.id === id);
    if (!record) throw new JuneError("not_found", "session not found");
    return record;
  };

  const replace = (next: ThreadRecord) => {
    records = records.map((record) => (record.id === next.id ? next : record));
  };

  return {
    get,
    has: (id) => records.some((record) => record.id === id),
    list: () => records.toSorted(byPosition),
    add: (record) => {
      records = [record, ...records];
    },
    append: (id, message) => {
      const thread = get(id);
      const titled = thread.title === UNTITLED && message.role === "user";
      const next: ThreadRecord = {
        ...thread,
        title: titled ? titleOf(message.content) : thread.title,
        lastActivityAt: message.createdAt,
        failed: message.kind === "error",
        messages: [...thread.messages, message],
      };
      replace(next);
      onStored(id, message);
    },
    setToolCalls: (id, messageId, toolCalls) => {
      const thread = get(id);
      replace({
        ...thread,
        messages: thread.messages.map((message) =>
          message.id === messageId ? { ...message, toolCalls } : message,
        ),
      });
      onStored(id);
    },
  };
}
