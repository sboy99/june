import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { createFakeClient } from "../../api/fake.ts";
import { ApiProvider } from "../../api/react.ts";
import { useLiveSync } from "../../api/sync.ts";
import { type AskChannel, ChatView, useReattach } from "../index.ts";
import { stubLayout } from "./layout.ts";
import { thread } from "./load.tsx";

let restoreLayout: () => void;

beforeEach(() => {
  restoreLayout = stubLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout();
  localStorage.clear();
});

/** A `BroadcastChannel` in memory: a post reaches every other end, never its own. */
function channelStub() {
  let ends: readonly { listeners: Set<(event: MessageEvent) => void> }[] = [];
  return (): AskChannel => {
    const end = { listeners: new Set<(event: MessageEvent) => void>() };
    ends = [...ends, end];
    return {
      postMessage: (data: unknown) => {
        for (const other of ends.filter((each) => each !== end)) {
          for (const listener of other.listeners) listener(new MessageEvent("message", { data }));
        }
      },
      addEventListener: (_: "message", listener: (event: MessageEvent) => void) => {
        end.listeners.add(listener);
      },
      removeEventListener: (_: "message", listener: (event: MessageEvent) => void) => {
        end.listeners.delete(listener);
      },
    };
  };
}

const fakeJune = () =>
  createFakeClient({
    seed: {
      threads: [thread([])],
      memories: [{ id: "depot", content: "depot cache: three stale routes" }],
    },
    speed: Number.POSITIVE_INFINITY,
  });

/** A live channel that never says anything. */
const deaf = (june: JuneClient): JuneClient => ({
  ...june,
  events: async function* () {},
});

/** What the app runs beside the chat. */
function Sync() {
  useLiveSync();
  useReattach();
  return null;
}

/** One tab of the app, with a query cache of its own. */
function openTab(june: JuneClient, channel?: AskChannel) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <ApiProvider client={june} queryClient={queryClient}>
      <Sync />
      <ChatView {...(channel ? { channel } : {})} />
    </ApiProvider>,
  );
  const tab = within(container);
  return {
    ...tab,
    input: () => tab.getByRole<HTMLTextAreaElement>("textbox", { name: "Message June" }),
    records: () => tab.queryAllByRole("button", { name: /ask/ }).map((row) => row.textContent),
  };
}

type Tab = ReturnType<typeof openTab>;

async function askToDelete(tab: Tab) {
  await tab.findByText("Nothing on the wire yet.");
  fireEvent.change(tab.input(), { target: { value: "delete depot cache" } });
  fireEvent.keyDown(tab.input(), { key: "Enter" });
  await tab.findByRole("button", { name: "Leave it" });
}

const APPROVED = "✓ askdelete depot cache approved";

test("shows the ask and locks the composer in a tab opened after it was asked", async () => {
  const june = fakeJune();
  await askToDelete(openTab(june));

  const second = openTab(june);

  await second.findByRole("group", { name: "Delete depot cache (1 memory)?" });
  expect(second.input().disabled).toBe(true);
  expect(second.input().placeholder).toBe("Answer the ask first.");
});

test("an answer in one tab updates the other over the channel, without a server event", async () => {
  const june = fakeJune();
  const channel = channelStub();
  const first = openTab(june, channel());
  await askToDelete(first);
  const second = openTab(deaf(june), channel());
  await second.findByRole("button", { name: "Leave it" });

  fireEvent.click(first.getByRole("button", { name: "Delete" }));

  await waitFor(() => expect(second.records()).toEqual([APPROVED]));
  expect(second.queryByRole("button", { name: "Leave it" })).toBeNull();
  expect(second.input().disabled).toBe(false);
});

test("a server event alone brings an ask to an open tab, and its answer", async () => {
  const june = fakeJune();
  const second = openTab(june);
  await second.findByText("Nothing on the wire yet.");
  const first = openTab(june);
  await askToDelete(first);
  await second.findByRole("button", { name: "Leave it" });

  fireEvent.click(first.getByRole("button", { name: "Leave it" }));

  await waitFor(() => expect(second.records()).toEqual(["– askdelete depot cache left it"]));
  expect(second.input().disabled).toBe(false);
});

test("answers from a tab that did not ask", async () => {
  const june = fakeJune();
  const first = openTab(june);
  await askToDelete(first);
  const second = openTab(june);

  fireEvent.click(await second.findByRole("button", { name: "Delete" }));

  await first.findByText(/won't come up again/);
  expect(first.records()).toEqual([APPROVED]);
  expect(second.records()).toEqual([APPROVED]);
});

test("does not send a saved draft while an ask from elsewhere is open", async () => {
  const june = fakeJune();
  await askToDelete(openTab(june));
  localStorage.clear();
  const second = openTab(june);
  await second.findByRole("button", { name: "Leave it" });

  fireEvent.change(second.input(), { target: { value: "and another thing" } });

  expect(second.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled).toBe(true);
});

test("an answer that lost the race shows the one June took, with no error", async () => {
  const june = fakeJune();
  await askToDelete(openTab(june));
  const second = openTab(deaf(june));
  await second.findByRole("button", { name: "Delete" });
  const [asked] = await june.approvals.list();
  if (!asked) throw new Error("nothing was asked");
  await act(() =>
    june.approvals.decide(asked.id, { decision: "deny", sessionId: asked.sessionId }),
  );

  fireEvent.click(second.getByRole("button", { name: "Delete" }));

  await waitFor(() => expect(second.records()).toEqual(["– askdelete depot cache left it"]));
  expect(second.queryByRole("alert")).toBeNull();
});

test("opens the ask again with an ERROR row when June does not get an answer", async () => {
  const june = fakeJune();
  await askToDelete(openTab(june));
  const second = openTab({
    ...june,
    approvals: {
      ...june.approvals,
      decide: () => Promise.reject(new JuneError("network", "gone")),
    },
  });

  fireEvent.click(await second.findByRole("button", { name: "Delete" }));

  expect((await second.findByRole("alert")).textContent).toContain(
    "June didn't get your answer. Answer again.",
  );
  expect(second.getByRole("button", { name: "Leave it" })).toBeTruthy();
  expect(second.input().disabled).toBe(true);
});

test("shows June's reply in a tab that did not ask, once it is stored", async () => {
  const june = fakeJune();
  const second = openTab(june);
  await second.findByText("Nothing on the wire yet.");
  const first = openTab(june);
  await askToDelete(first);
  await second.findByRole("button", { name: "Leave it" });

  fireEvent.click(first.getByRole("button", { name: "Delete" }));

  await second.findByText(/won't come up again/);
});

/** `june`, with the threads whose Turns are being read on, and each one that has been. */
function watched(june: JuneClient) {
  let reading: readonly string[] = [];
  let attached: readonly string[] = [];
  const client: JuneClient = {
    ...june,
    attach: async function* (threadId, options) {
      attached = [...attached, threadId];
      reading = [...reading, threadId];
      try {
        yield* june.attach(threadId, options);
      } finally {
        reading = reading.filter((other) => other !== threadId);
      }
    },
  };
  return { client, reading: () => reading, attached: () => attached };
}

test("a page reloaded mid-ask reads the Turn on, so the reply shows once answered", async () => {
  const june = fakeJune();
  await askToDelete(openTab(june));
  cleanup();

  const { client, reading } = watched(june);
  const reloaded = openTab(deaf(client));
  await waitFor(() => expect(reading()).toEqual(["mall"]));
  fireEvent.click(await reloaded.findByRole("button", { name: "Delete" }));

  await reloaded.findByText(/won't come up again/);
  await waitFor(() => expect(reading()).toEqual([]));
});

test("does not read on a Turn the page is already reading", async () => {
  const { client, attached } = watched(fakeJune());
  const tab = openTab(client);
  await askToDelete(tab);

  fireEvent.click(tab.getByRole("button", { name: "Delete" }));

  await tab.findByText(/won't come up again/);
  expect(attached()).toEqual([]);
});
