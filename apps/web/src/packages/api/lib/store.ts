import type { SessionId } from "@june/contracts/ids";
import type { Message, Thread } from "@june/contracts/threads";
import { JuneError } from "../errors.ts";

export interface ThreadRecord extends Thread {
  /** Oldest first. */
  readonly messages: readonly Message[];
}

const TITLE_MAX_CHARS = 80;
export const UNTITLED = "Untitled";

/** As the server titles a Session: on one line, cut by code point. */
function titleOf(message: string): string {
  const chars = Array.from(message.replace(/\s+/g, " ").trim());
  if (chars.length === 0) return UNTITLED;
  if (chars.length <= TITLE_MAX_CHARS) return chars.join("");
  return `${chars.slice(0, TITLE_MAX_CHARS - 1).join("")}…`;
}

/** The fake's threads. Every change replaces the records it touches. */
export interface ThreadStore {
  has(id: string): boolean;
  /** Last activity first. */
  list(): readonly ThreadRecord[];
  get(id: SessionId): ThreadRecord;
  add(record: ThreadRecord): void;
  append(id: SessionId, message: Message): void;
  setToolCalls(id: SessionId, messageId: string, toolCalls: Message["toolCalls"]): void;
}

export function createThreadStore(seeded: readonly ThreadRecord[]): ThreadStore {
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
    list: () =>
      records.toSorted((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt)),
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
        messages: [...thread.messages, message],
      };
      replace(next);
    },
    setToolCalls: (id, messageId, toolCalls) => {
      const thread = get(id);
      replace({
        ...thread,
        messages: thread.messages.map((message) =>
          message.id === messageId ? { ...message, toolCalls } : message,
        ),
      });
    },
  };
}
