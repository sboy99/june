import { createSessionResponseSchema, type Thread, UNTITLED } from "@june/contracts/threads";
import type { JuneClient } from "../client.ts";
import { paginate, paginateThreads } from "./page.ts";
import type { ThreadRecord, ThreadStore } from "./store.ts";

const summary = ({ messages: _, state: __, ...thread }: ThreadRecord): Thread => thread;

interface Deps {
  readonly now: () => number;
  readonly nextId: (kind: string) => string;
}

/** Adds an empty thread to the store. */
export function openThread(store: ThreadStore, { now, nextId }: Deps) {
  const { sessionId } = createSessionResponseSchema.parse({ sessionId: nextId("session") });
  const lastActivityAt = new Date(now()).toISOString();
  store.add({ id: sessionId, title: UNTITLED, lastActivityAt, messages: [] });
  return sessionId;
}

/** The fake's reading and creating of threads and their messages. */
export function threadClients(store: ThreadStore, { now, nextId }: Deps) {
  const threads: JuneClient["threads"] = {
    list: async (query = {}) => paginateThreads(store.list().map(summary), query),
    create: async () => {
      const sessionId = openThread(store, { now, nextId });
      return { sessionId };
    },
    state: async (threadId) => store.get(threadId).state ?? { threat: null, legs: [] },
  };
  const listMessages: JuneClient["messages"]["list"] = async (threadId, query = {}) =>
    paginate(store.get(threadId).messages.toReversed(), query);
  return { threads, listMessages };
}
