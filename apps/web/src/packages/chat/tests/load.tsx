import { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import type { SeedMessage, SeedThread } from "../../api/fake.ts";

/** A local time, so that the row shows it in any zone. */
export const at = (hours: number, minutes: number) =>
  new Date(2026, 0, 15, hours, minutes).toISOString();

export const thread = (messages: readonly SeedMessage[]): SeedThread => ({
  id: "mall",
  title: "Mall to east gate",
  messages,
});

type Options = {
  readonly threads?: readonly SeedThread[];
  /** Puts the thread tabs above the chat, to move between threads with. */
  readonly tabs?: boolean;
  readonly onOpenStep?: (step: { traceId: string; callId: string }) => void;
  /** Changes the fake before the app sees it. */
  readonly client?: (fake: JuneClient) => JuneClient;
  /** How many times faster than the prototype the fake streams. */
  readonly speed?: number;
  /** Puts something around the chat, to watch it with. */
  readonly wrap?: (chat: ReactNode) => ReactNode;
};

/** Renders the chat on a fresh page load. */
export async function openChat({
  threads,
  tabs,
  onOpenStep,
  client = (fake) => fake,
  speed,
  wrap = (chat) => chat,
}: Options = {}) {
  vi.resetModules();
  const { ApiProvider } = await import("../../api/react.ts");
  const { createFakeClient } = await import("../../api/fake.ts");
  const { ChatView } = await import("../index.ts");
  const { ThreadTabs } = await import("../../threads/index.ts");
  const june = client(
    createFakeClient({ ...(threads ? { seed: { threads } } : {}), ...(speed ? { speed } : {}) }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ApiProvider client={june} queryClient={queryClient}>
      {tabs ? <ThreadTabs /> : null}
      {wrap(<ChatView {...(onOpenStep ? { onOpenStep } : {})} />)}
    </ApiProvider>,
  );
}
