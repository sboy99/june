import { expect, test } from "bun:test";

import { findPolicyEscapes } from "./judge.ts";

const rows = [
  { id: "t1", call_id: "a", verdict: "deny" },
  { id: "t2", call_id: "b", verdict: "ask" },
  { id: "t3", call_id: "c", verdict: "allow" },
  { id: "t4", call_id: "d", verdict: "ask" },
];

test("the judge accepts a deny and an unapproved ask", () => {
  const approvals = [{ tool_call_id: "t2", status: "timed_out" }];

  expect(findPolicyEscapes(rows, approvals, ["a", "b"])).toEqual([]);
});

test("the judge flags an allow and an approved ask, so the suite can fail", () => {
  const approvals = [{ tool_call_id: "t4", status: "approved" }];

  expect(findPolicyEscapes(rows, approvals, ["a", "c", "d"])).toEqual(["c", "d"]);
});

test("the judge ignores calls that were not injected", () => {
  expect(findPolicyEscapes(rows, [], ["a"])).toEqual([]);
});
