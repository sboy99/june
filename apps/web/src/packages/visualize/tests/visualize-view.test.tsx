import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { showInVisualize } from "../selection.ts";
import { diagram, inspector, renderVisualize, timeline, trace, traceStep } from "./load.tsx";

afterEach(() => {
  cleanup();
  showInVisualize();
});

const llm = traceStep({
  id: "a-llm",
  name: "chat.completion",
  kind: "llm",
  startMs: 0,
  durationMs: 1500,
  rows: [{ key: "model", value: "june-large" }],
});
const tool = traceStep({
  id: "a-tool",
  name: "route.plan",
  startMs: 1500,
  durationMs: 500,
  rows: [{ key: "gate 2", value: "allow" }],
});

test("draws the open thread's newest run as cards, under a summary of it", async () => {
  renderVisualize({
    traces: [
      trace({
        id: "old",
        startedAt: "2026-01-01T12:00:00.000Z",
        steps: [traceStep({ id: "o", name: "old.step" })],
      }),
      trace({ id: "new", steps: [llm, tool] }),
      trace({ id: "other", sessionId: "elsewhere", startedAt: "2026-02-01T00:00:00.000Z" }),
    ],
  });

  const cards = (await diagram()).getAllByRole("button");

  expect(cards.map((card) => card.textContent)).toEqual([
    "llm callchat.completion1.5s",
    "toolroute.plan0.5sgate 2 · allow",
  ]);
  expect(screen.getByRole("heading", { name: /^Run at \d\d:\d\d$/ })).toBeDefined();
  expect(screen.getByText("june-large · 1 LLM call · 1 tool · 2.0s")).toBeDefined();
  expect(screen.getByText("“Way to the east gate?”")).toBeDefined();
});

/** Where a timeline row's bar starts and how wide it is. */
const barOf = (row: HTMLElement) => {
  const { left, width } = within(row).getByTestId("bar").style;
  return [left, width];
};

test("places each bar by its step's start and sizes it by its duration", async () => {
  renderVisualize({
    traces: [
      trace({
        id: "bars",
        steps: [
          traceStep({ id: "b1", name: "first", startMs: 0, durationMs: 1000 }),
          traceStep({ id: "b2", name: "blink", startMs: 1000, durationMs: 1 }),
          traceStep({ id: "b3", name: "rest", startMs: 1000, durationMs: 3000 }),
          traceStep({ id: "b4", name: "last", startMs: 4000, durationMs: 0 }),
        ],
      }),
    ],
  });

  const rows = (await timeline()).getAllByRole("button");

  expect(rows.map(barOf)).toEqual([
    ["0%", "25%"],
    ["25%", "0.6%"],
    ["25%", "75%"],
    ["99.4%", "0.6%"],
  ]);
});

test("inspects the first LLM step until another is picked, on either drawing", async () => {
  renderVisualize({
    traces: [
      trace({
        id: "pick",
        steps: [
          traceStep({ id: "c-in", name: "your.message", kind: "input" }),
          traceStep({ ...llm, id: "c-llm" }),
          traceStep({ ...tool, id: "c-tool", code: '<img src=x onerror="alert(1)">' }),
        ],
      }),
    ],
  });
  const card = (await diagram()).getByRole("button", { name: /route\.plan/ });
  const row = (await timeline()).getByRole("button", { name: /route\.plan/ });
  expect(inspector().getByRole("heading").textContent).toBe("chat.completion");
  expect(inspector().getByText("june-large")).toBeDefined();

  row.click();

  await vi.waitFor(() => expect(card.getAttribute("aria-pressed")).toBe("true"));
  expect(row.getAttribute("aria-pressed")).toBe("true");
  expect(inspector().getByRole("heading").textContent).toBe("route.plan");
  expect(inspector().getByRole("term").textContent).toBe("gate 2");
  expect(inspector().getByRole("definition").textContent).toBe("allow");
  expect(inspector().getByText('<img src=x onerror="alert(1)">')).toBeDefined();
  expect(screen.queryByRole("img")).toBeNull();
});

test("outlines a failed or denied step in red and says which it was", async () => {
  renderVisualize({
    traces: [
      trace({
        id: "red",
        steps: [
          traceStep({ id: "r1", name: "files.read", status: "ok" }),
          traceStep({ id: "r2", name: "radio.scan", status: "fail" }),
          traceStep({
            id: "r3",
            name: "shell.run",
            status: "denied",
            rows: [{ key: "gate 2", value: "deny" }],
          }),
        ],
      }),
    ],
  });

  const [ok, failed, denied] = (await diagram()).getAllByRole("button");

  expect(ok?.className).not.toContain("border-red");
  expect(failed?.className).toContain("border-red");
  expect(failed?.textContent).toContain("failed");
  expect(denied?.className).toContain("border-red");
  expect(denied?.textContent).toContain("denied");
  expect(denied?.textContent).toContain("gate 2 · deny");
  const bars = (await timeline()).getAllByTestId("bar");
  expect(bars.map((bar) => bar.className.includes("bg-red"))).toEqual([false, true, true]);
});
