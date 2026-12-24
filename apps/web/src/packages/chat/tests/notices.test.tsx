import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stubLayout } from "./layout.ts";
import { at, openChat } from "./load.tsx";
import { delta, meta, sendScripted } from "./scripted.tsx";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

test("shows a warning from the stream as a status row that outlasts the Turn", async () => {
  const { emit, frames, stream } = await sendScripted();

  await emit(meta, delta("We wait."), { type: "warn", message: "Weepers 4, downwind." });
  await frames.next();

  expect(screen.getByRole("status").textContent).toContain("Weepers 4, downwind.");

  await act(async () => stream.end());
  await frames.next();
  await frames.next();

  expect(screen.getByRole("status").textContent).toContain("Weepers 4, downwind.");
});

const said = (content: string, hours: number) => ({
  role: "assistant" as const,
  content,
  createdAt: at(hours, 0),
});
const warn = (content: string, hours: number) => ({
  ...said(content, hours),
  kind: "warn" as const,
});
const error = (content: string, hours: number) => ({
  ...said(content, hours),
  kind: "error" as const,
});

/** Long enough that a row at its start is far off the screen. */
const chatter = Array.from({ length: 40 }, (_, n) => said(`Line ${n}.`, 9));

const threads = [
  { id: "mall", title: "Mall", messages: [warn("Old choir.", 7), said("Quiet.", 8)] },
  {
    id: "depot",
    title: "Depot",
    messages: [error("Old fault.", 6), warn("Choir ahead.", 10), ...chatter],
  },
  { id: "gate", title: "Gate", messages: [error("radio.scan failed.", 11)] },
];

const button = (name: string) => screen.findByRole("button", { name });
const flashed = () => document.querySelector("[data-flash]")?.textContent;

test("counts the warnings and errors of every thread", async () => {
  await openChat({ threads, status: true });

  expect(await button("warnings: 2")).toBeDefined();
  expect(await button("errors: 2")).toBeDefined();
});

test("jumps to the latest warning, in another thread and far up its log, and flashes it", async () => {
  await openChat({ threads, status: true });
  // The thread with the newest line opens first.
  await screen.findByText("radio.scan failed.");

  fireEvent.click(await button("warnings: 2"));

  expect(await screen.findByText("Choir ahead.")).toBeDefined();
  expect(screen.queryByText("radio.scan failed.")).toBeNull();
  await vi.waitFor(() => expect(flashed()).toContain("Choir ahead."));
  // The flash is over in a moment, and does not come back.
  await vi.waitFor(() => expect(flashed()).toBeUndefined(), { timeout: 3000 });
  expect(screen.getByText("Choir ahead.")).toBeDefined();
});

test("jumps to the latest error", async () => {
  await openChat({ threads, status: true });
  fireEvent.click(await button("warnings: 2"));
  await screen.findByText("Choir ahead.");

  fireEvent.click(await button("errors: 2"));

  await vi.waitFor(() => expect(flashed()).toContain("radio.scan failed."));
});

test("counts a warning as it arrives, and says June is busy", async () => {
  const { emit, frames } = await sendScripted("Go.", { status: true });

  await emit(meta, { type: "warn", message: "Weepers 4, downwind." });
  await frames.next();

  expect(await button("warnings: 1")).toBeDefined();
  expect(screen.getByText("busy")).toBeDefined();
});
