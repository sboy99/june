import type { StreamEventInput } from "@june/contracts/stream";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { stubLayout } from "./layout.ts";
import { openChat, thread } from "./load.tsx";
import { input, meta, pressEnter, sendScripted, type } from "./scripted.tsx";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

const memories = [{ id: "depot", content: "depot cache: three stale routes" }];

/** Asks June to forget something, so that she asks first. */
async function sendDelete(wrapped: (fake: JuneClient) => JuneClient = (fake) => fake) {
  let june: JuneClient | undefined;
  await openChat({
    threads: [thread([])],
    memories,
    speed: Number.POSITIVE_INFINITY,
    client: (fake) => {
      june = fake;
      return wrapped(fake);
    },
  });
  await type("delete depot cache");
  pressEnter();
  await screen.findByRole("button", { name: "Leave it" });
  return june as JuneClient;
}

const ask = () => screen.getByRole("group", { name: "Delete depot cache (1 memory)?" });
const records = () =>
  within(screen.getByRole("list", { name: "Tool calls" }))
    .getAllByRole("button")
    .map((row) => row.textContent);

test("asks before a delete, with the safe choice first, and locks the composer saying why", async () => {
  await sendDelete();

  expect(
    within(ask())
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Leave it", "Delete"]);
  expect(input().disabled).toBe(true);
  expect(input().placeholder).toBe("Answer the ask first.");
});

test("approving collapses the ask to a record, unlocks the composer and forgets", async () => {
  const june = await sendDelete();

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  await screen.findByText(/won't come up again/);
  expect(records()).toEqual(["✓ askdelete depot cache approved"]);
  expect(screen.queryByRole("button", { name: "Leave it" })).toBeNull();
  await waitFor(() => expect(input().disabled).toBe(false));
  expect(input().placeholder).toBe("Tell June where you need to be…");
  expect(await june.memory.list()).toEqual([]);
});

test("leaving it records that, and deletes nothing", async () => {
  const june = await sendDelete();

  fireEvent.click(screen.getByRole("button", { name: "Leave it" }));

  await screen.findByText(/Leaving it\./);
  expect(records()).toEqual(["– askdelete depot cache left it"]);
  expect(await june.memory.list()).toHaveLength(1);
});

test("opens the ask again with an ERROR row when June does not get the answer", async () => {
  let refuse = (_: unknown) => {};
  await sendDelete((fake) => ({
    ...fake,
    approvals: {
      ...fake.approvals,
      decide: () => new Promise((_, reject) => (refuse = reject)),
    },
  }));

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  // Collapsed at once, before June has said anything.
  await waitFor(() => expect(records()).toEqual(["✓ askdelete depot cache approved"]));
  expect(screen.queryByRole("button", { name: "Leave it" })).toBeNull();

  await act(async () => refuse(new JuneError("network", "gone")));

  expect((await screen.findByRole("alert")).textContent).toContain(
    "June didn't get your answer. Answer again.",
  );
  expect(ask()).toBeTruthy();
  expect(input().disabled).toBe(true);
});

const askFor = (extra: Record<string, unknown> = {}) =>
  ({
    type: "approval_required",
    approvalId: "a1",
    callId: "c1",
    tool: "files.delete",
    args: { path: "depot-cache/*" },
    ...extra,
  }) as StreamEventInput;

test("asks in the words June put it in", async () => {
  const { emit, frames } = await sendScripted();

  await emit(
    meta,
    askFor({ tool: "shell", args: { command: "ls" }, verb: "Run", target: "ls", scope: "(here)" }),
  );
  await frames.next();

  expect(screen.getByRole("group", { name: "Run ls (here)?" })).toBeTruthy();
});

test("takes no words from a tool's arguments", async () => {
  const { emit, frames } = await sendScripted();

  await emit(meta, askFor({ args: { verb: "Read", target: "the weather" } }));
  await frames.next();

  const name = "Run files.delete (verb: Read · target: the weather)?";
  expect(screen.getByRole("group", { name })).toBeTruthy();
});

test("says which tool it would run, when the arguments name no verb and target", async () => {
  const { emit, frames } = await sendScripted();

  await emit(meta, askFor());
  await frames.next();

  expect(screen.getByRole("group", { name: "Run files.delete (depot-cache/*)?" })).toBeTruthy();
});

test("warns, and never asks, when a scheduled run wanted the call", async () => {
  const { emit, frames } = await sendScripted();

  await emit(
    meta,
    askFor({
      principal: "scheduler",
      verb: "Delete",
      target: "depot-cache/*",
      scope: "(3 routes)",
    }),
    { type: "tool_result", callId: "c1", ok: false, output: "denied" },
  );
  await frames.next();

  const warning = screen.getByText(
    "A scheduled run wanted to delete depot-cache/*. It can't ask you, so it was denied.",
  );
  expect(warning.closest("[role=status]")?.textContent).toContain("WARN");
  expect(screen.queryByRole("button", { name: "Leave it" })).toBeNull();
  expect(input().disabled).toBe(false);
  expect(records()).toEqual(["✕ toolfiles.delete depot-cache/*"]);
});
