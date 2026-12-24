import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { JuneClient } from "../../api/client.ts";
import { createFakeClient, type FakeSeed, type SeedTrace } from "../../api/fake.ts";
import { ApiProvider } from "../../api/react.ts";
import { VisualizeView } from "../index.ts";

type TraceStepSeed = SeedTrace["steps"][number];

export const traceStep = (
  fields: Partial<TraceStepSeed> & Pick<TraceStepSeed, "id" | "name">,
): TraceStepSeed => ({
  kind: "tool",
  startMs: 0,
  durationMs: 100,
  status: "ok",
  rows: [],
  ...fields,
});

/** A run of the thread "gate", started at 12:00 UTC unless said otherwise. */
export const trace = (fields: Partial<SeedTrace> & Pick<SeedTrace, "id">): SeedTrace => ({
  sessionId: "gate",
  prompt: "Way to the east gate?",
  startedAt: "2026-01-02T12:00:00.000Z",
  steps: [],
  ...fields,
});

type Options = {
  readonly traces?: readonly SeedTrace[];
  /** The one thread there is. */
  readonly thread?: { readonly id: string; readonly title: string };
  /** Changes the fake before the view sees it. */
  readonly client?: (fake: JuneClient) => JuneClient;
};

export function renderVisualize({
  traces = [],
  client = (fake) => fake,
  thread = { id: "gate", title: "East gate" },
}: Options = {}) {
  const seed: FakeSeed = { threads: [thread], traces };
  const june = client(createFakeClient({ seed }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ApiProvider client={june} queryClient={queryClient}>
      <VisualizeView />
    </ApiProvider>,
  );
  return { june, queryClient };
}

export const diagram = async () => within(await screen.findByRole("list", { name: "Run steps" }));
export const timeline = async () => within(await screen.findByRole("list", { name: "Timeline" }));
export const inspector = () => within(screen.getByRole("region", { name: "Step inspector" }));
