import type { SessionId } from "@june/contracts/ids";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, createElement, type ReactNode, useContext } from "react";
import type { JuneClient } from "./client.ts";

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

const threads = ["june", "threads"] as const;
const messages = ["june", "messages"] as const;

/** Every TanStack Query key, so that what a mutation invalidates is decided here. */
export const queryKeys = {
  threads: { all: threads, list: () => [...threads, "list"] as const },
  messages: {
    all: messages,
    list: (threadId: SessionId) => [...messages, "list", threadId] as const,
  },
};
