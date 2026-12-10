import { expect, test } from "bun:test";

import { fromWireToolName, toWireToolName } from "./wire-tool-name.ts";

test("encodes dotted tool names into the characters providers accept", () => {
  expect(toWireToolName("files.read")).toBe("files__read");
  expect(toWireToolName("mcp.srv.do_it")).toMatch(/^[a-zA-Z0-9_-]+$/);
});

test("round-trips dotted tool names", () => {
  for (const name of ["files.read", "mcp.srv.do_it", "plain"]) {
    expect(fromWireToolName(toWireToolName(name))).toBe(name);
  }
});
