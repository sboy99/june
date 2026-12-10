import { expect, test } from "bun:test";

import type { UserDataExport, UserDeleteReport } from "@june/core";
import { Hono } from "hono";

import { userRoutes, UserService } from "./index.ts";

const EXPORT: UserDataExport = {
  userId: "me",
  exportedAt: "2026-03-01T00:00:00.000Z",
  sources: { memories: { memories: [] } },
};
const REPORT: UserDeleteReport = {
  counts: { memories: 2, conversations: 5 },
  auditRowsTombstoned: 7,
  tombstone: "tombstone:abc",
};

function appWith() {
  const calls: string[] = [];
  const app = new Hono().route(
    "/user",
    userRoutes(
      new UserService({
        userId: "me",
        userData: {
          export: async (userId) => (calls.push(`export ${userId}`), EXPORT),
          delete: async (userId) => (calls.push(`delete ${userId}`), REPORT),
        },
      }),
    ),
  );
  return { app, calls };
}

test("POST /user/export returns the configured user's export as a JSON download", async () => {
  const { app, calls } = appWith();

  const res = await app.request("/user/export", { method: "POST" });

  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toContain("attachment");
  expect(await res.json()).toEqual(EXPORT);
  expect(calls).toEqual(["export me"]);
});

test("DELETE /user with the user id in X-Confirm-Delete deletes and reports per-source counts", async () => {
  const { app, calls } = appWith();

  const res = await app.request("/user", {
    method: "DELETE",
    headers: { "X-Confirm-Delete": "me" },
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ counts: REPORT.counts, auditRowsTombstoned: 7 });
  expect(calls).toEqual(["delete me"]);
});

test("DELETE /user without the confirmation header is refused and deletes nothing", async () => {
  const { app, calls } = appWith();

  const res = await app.request("/user", { method: "DELETE" });

  expect(res.status).toBe(400);
  expect(calls).toEqual([]);
});

test("DELETE /user with the wrong user id in the header is refused and deletes nothing", async () => {
  const { app, calls } = appWith();

  const res = await app.request("/user", {
    method: "DELETE",
    headers: { "X-Confirm-Delete": "someone-else" },
  });

  expect(res.status).toBe(400);
  expect(calls).toEqual([]);
});
