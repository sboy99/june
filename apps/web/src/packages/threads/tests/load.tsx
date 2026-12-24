import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import type { SeedThread } from "../../api/fake.ts";

const MINUTE_MS = 60_000;

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString();

const thread = (id: string, title: string, minutes: number): SeedThread => ({
  id,
  title,
  messages: [{ role: "user", content: title, createdAt: ago(minutes) }],
});

/** Seeded out of order, so that sorting is the list's doing. */
export const seed = (): readonly SeedThread[] => [
  thread("depot", "Depot audit", 2900),
  { ...thread("mall", "Mall to east gate", 2), live: true },
  { ...thread("tower", "Radio tower", 8600), failed: true },
  thread("kessel", "Kessel tap", 180),
];

type Options = {
  readonly threads?: readonly SeedThread[];
  /** Changes the fake before the app sees it. */
  readonly client?: (fake: JuneClient) => JuneClient;
};

/** Loads `threads` afresh, as a page load does: its saved state comes from storage. */
export async function loadThreads({ threads = seed(), client = (fake) => fake }: Options = {}) {
  vi.resetModules();
  const { ApiProvider } = await import("../../api/react.ts");
  const { createFakeClient } = await import("../../api/fake.ts");
  const entry = await import("../index.ts");
  const june = client(createFakeClient({ seed: { threads } }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <ApiProvider client={june} queryClient={queryClient}>
      {children}
    </ApiProvider>
  );
  return { ...entry, wrapper, render: (ui: ReactNode) => render(ui, { wrapper }) };
}

export const tabNames = () => screen.queryAllByRole("tab").map((tab) => tab.getAttribute("title"));

export const selectedTab = () => screen.getByRole("tab", { selected: true }).getAttribute("title");

/** The rows of the Routes list: title and what stands on its right. */
export const routes = () =>
  within(screen.getByRole("list", { name: "Routes" }))
    .getAllByRole("button")
    .map((row) => Array.from(row.children, (part) => part.textContent));
