import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { loadThreads } from "./load.tsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function hooks() {
  const threads = await loadThreads({ threads: [{ id: "a", title: "Depot audit" }] });
  const view = renderHook(
    () => ({ active: threads.useActiveThread(), actions: threads.useThreadActions() }),
    { wrapper: threads.wrapper },
  );
  await waitFor(() => expect(view.result.current.active.thread).toBeDefined());
  return view;
}

test("renames a thread here, and keeps the name across a reload", async () => {
  const first = await hooks();
  const { thread } = first.result.current.active;
  if (!thread) throw new Error("no thread");

  act(() => first.result.current.actions.rename(thread.id, "  Cache audit  "));

  expect(first.result.current.active.thread?.title).toBe("Cache audit");
  first.unmount();
  const second = await hooks();
  expect(second.result.current.active.thread?.title).toBe("Cache audit");
});

test("an empty name goes back to the server's title", async () => {
  const { result } = await hooks();
  const { thread } = result.current.active;
  if (!thread) throw new Error("no thread");

  act(() => result.current.actions.rename(thread.id, "Cache audit"));
  act(() => result.current.actions.rename(thread.id, " "));

  expect(result.current.active.thread?.title).toBe("Depot audit");
});
