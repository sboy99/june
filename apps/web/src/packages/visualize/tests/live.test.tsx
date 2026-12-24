import type { TraceStepId } from "@june/contracts/ids";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { writeTraceSteps } from "../../api/live-traces.ts";
import { showInVisualize } from "../selection.ts";
import { diagram, renderVisualize, trace, traceStep } from "./load.tsx";

afterEach(() => {
  cleanup();
  showInVisualize();
});

const context = traceStep({ id: "a", name: "context.build", startMs: 0 });
const model = traceStep({ id: "b", name: "chat", startMs: 100, status: "running" });
const tool = traceStep({ id: "c", name: "tool.files.list", startMs: 200 });

/** A fake whose read of a run's steps waits to be let through, answering as it was when asked. */
function heldReads() {
  const gate = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  const client = (fake: JuneClient): JuneClient => ({
    ...fake,
    traces: {
      ...fake.traces,
      get: async (id) => {
        const read = await fake.traces.get(id);
        asked.resolve();
        await gate.promise;
        return read;
      },
    },
  });
  return { client, asked: asked.promise, release: () => gate.resolve() };
}

test("keeps the steps streamed while a read of them was under way, in start order", async () => {
  const held = heldReads();
  const { queryClient } = renderVisualize({
    traces: [trace({ id: "live", steps: [context, model] })],
    client: held.client,
  });
  await held.asked;

  const done = { ...model, id: "b" as TraceStepId, status: "ok" as const };
  writeTraceSteps(queryClient, [
    { type: "trace_step", traceId: "live", step: tool },
    { type: "trace_step", traceId: "live", step: done },
  ] as never);
  held.release();

  const cards = await (await diagram()).findAllByRole("button");
  await waitFor(() =>
    expect(cards.map((card) => card.textContent)).not.toContainEqual(
      expect.stringContaining("running"),
    ),
  );
  expect((await diagram()).getAllByRole("button").map((c) => c.textContent)).toEqual([
    expect.stringContaining("context.build"),
    expect.stringContaining("chat"),
    expect.stringContaining("tool.files.list"),
  ]);
});

test("reads a picked run the list does not hold by its id", async () => {
  showInVisualize({ traceId: "elsewhere", callId: "c-1" });

  renderVisualize({
    traces: [
      trace({ id: "here", prompt: "Newest here", steps: [context] }),
      trace({ id: "elsewhere", sessionId: "other", steps: [{ ...tool, callId: "c-1" }] }),
    ],
  });

  expect((await (await diagram()).findByRole("button")).textContent).toContain("tool.files.list");
  expect(screen.queryByText("“Newest here”")).toBeNull();
});

test("says a picked run is not available rather than showing another", async () => {
  showInVisualize({ traceId: "gone", callId: "c-1" });

  renderVisualize({ traces: [trace({ id: "here", prompt: "Newest here", steps: [context] })] });

  expect(await screen.findByText("That run isn't available.")).toBeDefined();
  expect(screen.queryByText("“Newest here”")).toBeNull();
  screen.getByRole("button", { name: "Show the newest run" }).click();
  expect(await screen.findByText("“Newest here”")).toBeDefined();
});

test("picks the tool's step over the ask that waited for it, and shows a denial on its card", async () => {
  showInVisualize({ traceId: "asked", callId: "c-1" });
  const wait = traceStep({ id: "w", name: "approval.wait", kind: "context", callId: "c-1" });
  const refused = traceStep({
    id: "r",
    name: "tool.files.write",
    status: "denied",
    callId: "c-1",
    rows: [
      { key: "gate 2", value: "ask" },
      { key: "approval", value: "denied" },
    ],
  });

  renderVisualize({ traces: [trace({ id: "asked", steps: [wait, refused] })] });

  const [first, second] = (await diagram()).getAllByRole("button");
  expect(first?.getAttribute("aria-pressed")).toBe("false");
  expect(second?.getAttribute("aria-pressed")).toBe("true");
  expect(second?.textContent).toContain("gate 2 · ask");
  expect(second?.textContent).toContain("approval · denied");
});

test("drops a picked run when another thread is opened", async () => {
  showInVisualize({ traceId: "here", callId: "c-1" });
  renderVisualize({ traces: [trace({ id: "here", steps: [context] })] });
  await diagram();
  cleanup();

  renderVisualize({
    thread: { id: "mall", title: "Mall" },
    traces: [trace({ id: "there", sessionId: "mall", prompt: "In the mall", steps: [context] })],
  });

  expect(await screen.findByText("“In the mall”")).toBeDefined();
});
