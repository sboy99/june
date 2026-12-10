import { expect, test } from "bun:test";

import type { ReadyReport } from "@june/health";
import { Hono } from "hono";

import { healthRoutes } from "./index.ts";

const READY: ReadyReport = {
  ready: true,
  checks: { db: "ok", vec: "ok", model: "ok" },
  worker: "ok",
};

const appWith = (report: ReadyReport) =>
  new Hono().route(
    "/",
    healthRoutes({ health: { live: () => ({ status: "ok" }), ready: async () => report } }),
  );

test("GET /healthz answers 200 ok", async () => {
  const res = await appWith(READY).request("/healthz");

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok" });
});

test("GET /readyz answers 200 with every check when ready", async () => {
  const res = await appWith(READY).request("/readyz");

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(READY);
});

test("GET /readyz answers 503 when a check fails", async () => {
  const res = await appWith({
    ...READY,
    ready: false,
    checks: { ...READY.checks, model: "fail" },
  }).request("/readyz");

  expect(res.status).toBe(503);
  expect(((await res.json()) as ReadyReport).checks.model).toBe("fail");
});

test("a stale worker is reported on a 200 readiness", async () => {
  const res = await appWith({ ...READY, worker: "stale" }).request("/readyz");

  expect(res.status).toBe(200);
  expect(((await res.json()) as ReadyReport).worker).toBe("stale");
});
