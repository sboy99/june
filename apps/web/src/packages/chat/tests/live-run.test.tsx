import type { StreamEventInput } from "@june/contracts/stream";
import { act, cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { stubLayout } from "./layout.ts";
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

const call = (callId: string, tool: string): StreamEventInput => ({
  type: "tool_call",
  callId,
  tool,
  args: { to: "depot" },
});
const result = (callId: string, ok: boolean): StreamEventInput => ({
  type: "tool_result",
  callId,
  ok,
  output: "",
});

const tools = () =>
  within(screen.getByRole("list", { name: "Tool calls" }))
    .getAllByRole("button")
    .map((row) => row.textContent);

test("shows each tool running, then whether it ran or failed, before June says a word", async () => {
  const { emit, frames } = await sendScripted();

  await emit(meta, call("c1", "route.plan"), call("c2", "noise.count"));
  await frames.next();

  expect(tools()).toEqual(["… toolroute.plan depot", "… toolnoise.count depot"]);
  expect(screen.getAllByRole("article")).toHaveLength(1);

  await emit(result("c1", true), result("c2", false));
  await frames.next();

  expect(tools()).toEqual(["✓ toolroute.plan depot", "✕ toolnoise.count depot"]);
});

test("keeps the tool rows above the reply as it arrives", async () => {
  const { emit, frames, stream } = await sendScripted();
  await emit(meta, call("c1", "route.plan"));
  await frames.next();
  const row = screen.getByRole("button", { name: /route\.plan/ });

  await emit(result("c1", true), delta("We go."));
  await frames.next();
  await act(async () => stream.end());
  await frames.next();

  const reply = screen.getAllByRole("article")[1];
  expect(row.isConnected).toBe(true);
  expect(row.compareDocumentPosition(reply as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});
