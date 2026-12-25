import type { SessionId, TraceId } from "@june/contracts/ids";
import type { MemoryListQuery } from "@june/contracts/memory";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useSyncExternalStore,
} from "react";
import type { ApprovalQuery, JuneClient, PageQuery, RunQuery, TraceQuery } from "./client.ts";
import { type Forgets, type ForgetsState, isDeferring } from "./deferred.ts";

const ClientContext = createContext<JuneClient | null>(null);

interface ApiProviderProps {
  readonly client: JuneClient;
  readonly queryClient: QueryClient;
  readonly children: ReactNode;
}

export function ApiProvider({ client, queryClient, children }: ApiProviderProps) {
  return createElement(
    QueryClientProvider,
    { client: queryClient },
    createElement(ClientContext.Provider, { value: client }, children),
  );
}

export function useJuneClient(): JuneClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useJuneClient needs an ApiProvider above it");
  return client;
}

/** The client's forgets that can be undone; it must come from `deferForgets`. */
export function useForgets(): Forgets {
  const client = useJuneClient();
  if (!isDeferring(client)) throw new Error("useForgets needs a client from deferForgets");
  return client.forgets;
}

export function useForgetsState(): ForgetsState {
  const { subscribe, snapshot } = useForgets();
  return useSyncExternalStore(subscribe, snapshot);
}

const threads = ["june", "threads"] as const;
const messages = ["june", "messages"] as const;
const approvals = ["june", "approvals"] as const;
const schedules = ["june", "schedules"] as const;
const jobRuns = ["june", "jobRuns"] as const;
const memory = ["june", "memory"] as const;
const traces = ["june", "traces"] as const;

/** Every TanStack Query key, so that what a mutation invalidates is decided here. */
export const queryKeys = {
  threads: {
    all: threads,
    list: (query: PageQuery = {}) => [...threads, "list", query] as const,
    /** Every page of the list, read as one. */
    every: () => [...threads, "every"] as const,
    state: (threadId: SessionId | undefined) => [...threads, "state", threadId ?? null] as const,
  },
  messages: {
    all: messages,
    list: (threadId: SessionId, query: PageQuery = {}) =>
      [...messages, "list", threadId, query] as const,
    /** Every page of a thread read so far. Its data has another shape than one page's. */
    pages: (threadId: SessionId) => [...messages, "pages", threadId] as const,
    /** The Turns sent from this page: written as they stream, never read from the server. */
    sent: (threadId: SessionId | undefined) => [...messages, "sent", threadId ?? null] as const,
    /** A Turn this page did not send, while it reads on it. */
    attached: (threadId: SessionId) => [...messages, "attached", threadId] as const,
  },
  approvals: {
    all: approvals,
    list: (query: ApprovalQuery = {}) => [...approvals, "list", query] as const,
    /** A thread's answers given here or in another tab: never read from the server. */
    answers: (threadId: SessionId | undefined) =>
      [...approvals, "answers", threadId ?? null] as const,
  },
  schedules: { all: schedules, list: () => [...schedules, "list"] as const },
  jobRuns: {
    all: jobRuns,
    list: (query: RunQuery = {}) => [...jobRuns, "list", query] as const,
  },
  memory: {
    all: memory,
    list: (query: MemoryListQuery = {}) => [...memory, "list", query] as const,
  },
  traces: {
    all: traces,
    /** Every list, whatever its query. */
    lists: () => [...traces, "list"] as const,
    list: (query: TraceQuery = {}) => [...traces, "list", query] as const,
    detail: (traceId: TraceId) => [...traces, "detail", traceId] as const,
  },
};
