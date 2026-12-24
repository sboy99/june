import { sessionIdSchema, traceIdSchema } from "@june/contracts/ids";
import { QueryClient, useQueryClient } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, expect, test } from "vitest";
import { createFakeClient } from "../fake.ts";
import { ApiProvider, queryKeys, useJuneClient } from "../react.ts";

afterEach(cleanup);

test("provides the client and the query cache to the tree", () => {
  const client = createFakeClient();
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(ApiProvider, { client, queryClient, children });

  const { result } = renderHook(() => [useJuneClient(), useQueryClient()], { wrapper });

  expect(result.current[0]).toBe(client);
  expect(result.current[1]).toBe(queryClient);
});

test("useJuneClient outside an ApiProvider says what is missing", () => {
  expect(() => renderHook(() => useJuneClient())).toThrow("ApiProvider");
});

test("an area's key is a prefix of its queries, so invalidating it reaches them", () => {
  const id = sessionIdSchema.parse("s1");

  expect(queryKeys.threads.list().slice(0, 2)).toEqual(queryKeys.threads.all);
  expect(queryKeys.messages.list(id).slice(0, 2)).toEqual(queryKeys.messages.all);
  expect(queryKeys.messages.list(id)).toContain(id);
});

test("every area of the client has keys under its own prefix", () => {
  const session = sessionIdSchema.parse("s1");
  const trace = traceIdSchema.parse("t1");
  const keys = [
    [queryKeys.approvals.all, queryKeys.approvals.list({ sessionId: session })],
    [queryKeys.schedules.all, queryKeys.schedules.list()],
    [queryKeys.jobRuns.all, queryKeys.jobRuns.list({ status: "failed" })],
    [queryKeys.memory.all, queryKeys.memory.list({ kind: "episodic" })],
    [queryKeys.traces.all, queryKeys.traces.list()],
    [queryKeys.traces.all, queryKeys.traces.detail(trace)],
  ] as const;

  for (const [all, key] of keys) expect(key.slice(0, all.length)).toEqual(all);
  expect(Object.keys(queryKeys).toSorted()).toEqual(
    Object.keys(createFakeClient())
      .filter((area) => !["stream", "attach", "cancel", "events"].includes(area))
      .toSorted(),
  );
  expect(queryKeys.jobRuns.list({ status: "failed" })).not.toEqual(queryKeys.jobRuns.list());
});

test("pages of a list are cached apart", () => {
  const id = sessionIdSchema.parse("s1");

  expect(queryKeys.threads.list({ limit: 1 })).not.toEqual(queryKeys.threads.list());
  expect(queryKeys.messages.list(id, { cursor: "c" })).not.toEqual(queryKeys.messages.list(id));
});
