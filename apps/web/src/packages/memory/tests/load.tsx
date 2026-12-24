import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { JuneClient } from "../../api/client.ts";
import { deferForgets } from "../../api/deferred.ts";
import { createFakeClient, type SeedMemory } from "../../api/fake.ts";
import { ApiProvider } from "../../api/react.ts";

const MINUTE_MS = 60_000;

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString();

const memory = (
  id: string,
  content: string,
  importance: number,
  minutes: number,
  kind: SeedMemory["kind"] = "semantic",
): SeedMemory => ({ id, content, importance, kind, createdAt: ago(minutes) });

/** Seeded out of order, so that sorting is the view's doing. */
export const seed = (): readonly SeedMemory[] => [
  memory("water", "kessel st: water tap works", 0.6, 3000),
  memory("overpass", "overpass: choir rooted", 0.7, 15, "episodic"),
  memory("mara", "mara: left ankle, day 3", 0.9, 30),
  memory("dusk", "The east gate opens at dusk", 0.6, 2),
  memory("you", "you: walk point", 0.5, 9000),
  memory("depot", "depot cache: 3 routes", 0.3, 180, "episodic"),
];

type Options = {
  readonly memories?: readonly SeedMemory[];
  /** Changes the fake before the app sees it. */
  readonly client?: (fake: JuneClient) => JuneClient;
};

/** Renders `ui` on a fake that remembers `memories`. */
export function renderMemory(
  ui: ReactNode,
  { memories = seed(), client = (fake) => fake }: Options = {},
) {
  const june = deferForgets(client(createFakeClient({ seed: { memories } })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (child: ReactNode) => (
    <ApiProvider client={june} queryClient={queryClient}>
      {child}
    </ApiProvider>
  );
  const view = render(wrap(ui));
  /** Swaps what is on screen, as moving between views does: the client stays. */
  const show = (next: ReactNode) => view.rerender(wrap(next));
  return { ...view, june, show };
}

/** The rows of the list, each as the text of its parts. */
export const rows = () =>
  within(screen.getByRole("list", { name: "Memories" }))
    .getAllByRole("listitem")
    .map((row) => Array.from(row.children, (part) => part.textContent));

export const keys = () => rows().map(([key]) => key);
