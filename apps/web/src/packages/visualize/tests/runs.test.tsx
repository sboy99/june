import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { showInVisualize } from "../selection.ts";
import { diagram, inspector, renderVisualize, trace, traceStep } from "./load.tsx";

afterEach(() => {
  cleanup();
  showInVisualize();
});

const earlier = trace({
  id: "earlier",
  prompt: "Is the pharmacy safe?",
  startedAt: "2026-01-01T12:00:00.000Z",
  steps: [traceStep({ id: "e1", name: "memory.recall" })],
});
const latest = trace({ id: "latest", steps: [traceStep({ id: "l1", name: "route.plan" })] });

test("picks an earlier run of the thread from a list", async () => {
  renderVisualize({ traces: [earlier, latest] });
  await diagram();
  const picker = screen.getByRole<HTMLSelectElement>("combobox", { name: "Run" });
  expect([...picker.options].map((option) => option.textContent?.slice(8))).toEqual([
    "Way to the east gate?",
    "Is the pharmacy safe?",
  ]);

  fireEvent.change(picker, { target: { value: "earlier" } });

  expect(await screen.findByText("“Is the pharmacy safe?”")).toBeDefined();
  expect((await diagram()).getByRole("button").textContent).toContain("memory.recall");
  expect(inspector().getByRole("heading").textContent).toBe("memory.recall");
});

test("says that a thread has no runs yet", async () => {
  renderVisualize();

  expect(
    await screen.findByText("No runs in this route yet. Send a message, then come back."),
  ).toBeDefined();
});

test("shows a step still waiting or running as such", async () => {
  renderVisualize({
    traces: [
      trace({
        id: "live",
        steps: [
          traceStep({ id: "w1", name: "a", status: "running" }),
          traceStep({ id: "w2", name: "b", status: "pending" }),
        ],
      }),
    ],
  });

  const [running, pending] = (await diagram()).getAllByRole("button");

  expect(running?.textContent).toContain("running…");
  expect(pending?.textContent).toContain("waiting");
});

const refuse = () => Promise.reject(new JuneError("server", "not implemented"));

/** A fake whose first call of one `traces` method fails, as every call over HTTP does for now. */
const failingOnce = (method: "list" | "get") => (fake: JuneClient) => {
  let failed = false;
  const real = fake.traces[method] as (...args: unknown[]) => Promise<never>;
  const once = (...args: unknown[]) => {
    if (failed) return real(...args);
    failed = true;
    return refuse();
  };
  return { ...fake, traces: { ...fake.traces, [method]: once } };
};

test.each([
  ["list", "Runs didn't load. Retry to read them."],
  ["get", "This run didn't load. Retry to read it."],
] as const)("says when traces.%s fails, and reads again on Retry", async (method, message) => {
  renderVisualize({ traces: [latest], client: failingOnce(method) });
  expect((await screen.findByRole("alert")).textContent).toBe(message);

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  expect((await diagram()).getByRole("button").textContent).toContain("route.plan");
});
