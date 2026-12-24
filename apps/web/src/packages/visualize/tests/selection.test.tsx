import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { showInVisualize } from "../selection.ts";
import { diagram, inspector, renderVisualize, trace, traceStep } from "./load.tsx";

afterEach(cleanup);

const older = trace({
  id: "older",
  prompt: "Older one",
  startedAt: "2026-01-01T12:00:00.000Z",
  steps: [
    traceStep({ id: "s1", name: "chat.completion", kind: "llm" }),
    traceStep({ id: "s2", name: "route.plan", callId: "c-1" }),
    traceStep({ id: "s3", name: "route.plan", callId: "c-2" }),
  ],
});
const newer = trace({
  id: "newer",
  prompt: "Newer one",
  steps: [traceStep({ id: "n1", name: "noise.count", kind: "llm" })],
});

const pressed = async () =>
  (await diagram()).getAllByRole("button").map((card) => card.getAttribute("aria-pressed"));

test("shows the run of a tool call with that call's step selected", async () => {
  showInVisualize({ traceId: "older", callId: "c-2" });

  renderVisualize({ traces: [older, newer] });

  expect(await pressed()).toEqual(["false", "false", "true"]);
  expect(screen.getByText("“Older one”")).toBeDefined();
  expect(inspector().getByRole("heading").textContent).toBe("route.plan");
});

test("shows the newest run again when asked for no step", async () => {
  showInVisualize({ traceId: "older", callId: "c-2" });
  showInVisualize();

  renderVisualize({ traces: [older, newer] });

  expect(await pressed()).toEqual(["true"]);
  expect(screen.getByText("“Newer one”")).toBeDefined();
});
