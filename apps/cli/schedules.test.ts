import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ApiClient } from "./client.ts";
import { runRepl } from "./repl.ts";

interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

const SCHEDULES = [
  {
    id: "a1b2c3d4-0000",
    cron: "0 9 * * *",
    timezone: "Europe/Berlin",
    prompt: "summarise my inbox",
    status: "active",
    nextRunAt: "2030-01-01T08:00:00.000Z",
    createdAt: "2029-12-01T00:00:00.000Z",
  },
  {
    id: "ffee9988-1111",
    cron: "*/30 * * * *",
    timezone: "UTC",
    prompt: "check the build",
    status: "paused",
    nextRunAt: "2030-01-01T08:30:00.000Z",
    createdAt: "2029-12-02T00:00:00.000Z",
  },
];

const RUNS = [
  {
    id: "99887766-0000",
    scheduleId: "a1b2c3d4-0000",
    sessionId: "rs",
    fireTime: "2030-01-01T08:00:00.000Z",
    status: "failed",
    error: "budget exceeded",
    startedAt: "2030-01-01T08:00:01.000Z",
    finishedAt: "2030-01-01T08:00:09.000Z",
  },
  {
    id: "55443322-1111",
    scheduleId: "ffee9988-1111",
    sessionId: "rs2",
    fireTime: "2030-01-01T07:00:00.000Z",
    status: "succeeded",
    error: null,
    startedAt: "2030-01-01T07:00:01.000Z",
    finishedAt: "2030-01-01T07:00:09.000Z",
  },
];

async function* lines(...items: string[]): AsyncGenerator<string> {
  for (const item of items) yield item;
}

let dir: string;
let server: ReturnType<typeof Bun.serve>;
let requests: Recorded[];
let handler: (path: string, method: string) => Response;
let output: string;

const run = (...input: string[]) =>
  runRepl({
    client: new ApiClient(`http://127.0.0.1:${server.port}`),
    sessionFile: join(dir, "cli-session"),
    lines: lines(...input),
    print: (text) => {
      output += text;
    },
  });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "june-cli-schedules-"));
  requests = [];
  output = "";
  handler = (_path, method) =>
    method === "GET" ? Response.json(SCHEDULES) : new Response(null, { status: 204 });
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body: unknown = await req.json().catch(() => undefined);
      requests.push({ method: req.method, path: url.pathname + url.search, body });
      return handler(url.pathname, req.method);
    },
  });
});

afterEach(async () => {
  await server.stop(true);
  await rm(dir, { recursive: true, force: true });
});

test("/schedules prints a numbered list with short ids, status, cron, timezone and prompt", async () => {
  await run("/schedules", "/exit");

  expect(requests).toEqual([{ method: "GET", path: "/schedules", body: undefined }]);
  expect(output).toContain(
    "1. [a1b2c3d4] active 0 9 * * * Europe/Berlin next 2030-01-01T08:00Z: summarise my inbox",
  );
  expect(output).toContain(
    "2. [ffee9988] paused */30 * * * * UTC next 2030-01-01T08:30Z: check the build",
  );
});

test("/schedules says so when there is nothing to show", async () => {
  handler = () => Response.json([]);

  await run("/schedules", "/exit");

  expect(output).toContain("No schedules.");
});

test("/schedules pause <short id> patches the matching Schedule and confirms", async () => {
  handler = (_path, method) =>
    method === "GET" ? Response.json(SCHEDULES) : Response.json(SCHEDULES[0]);

  await run("/schedules pause a1b2c3d4", "/exit");

  expect(requests.at(-1)).toEqual({
    method: "PATCH",
    path: "/schedules/a1b2c3d4-0000",
    body: { status: "paused" },
  });
  expect(output).toContain("Paused a1b2c3d4.");
});

test("/schedules resume <short id> patches the Schedule to active", async () => {
  handler = (_path, method) =>
    method === "GET" ? Response.json(SCHEDULES) : Response.json(SCHEDULES[1]);

  await run("/schedules resume ffee9988", "/exit");

  expect(requests.at(-1)).toEqual({
    method: "PATCH",
    path: "/schedules/ffee9988-1111",
    body: { status: "active" },
  });
  expect(output).toContain("Resumed ffee9988.");
});

test("/schedules delete <short id> deletes the matching Schedule and confirms", async () => {
  await run("/schedules delete ffee9988", "/exit");

  expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: "/schedules/ffee9988-1111" });
  expect(output).toContain("Deleted ffee9988.");
});

test("/schedules with an unknown id, a missing id or an unknown action changes nothing", async () => {
  await run("/schedules delete zzzz", "/schedules delete", "/schedules explode a1b2c3d4", "/exit");

  expect(requests.some((r) => r.method !== "GET")).toBe(false);
  expect(output).toContain("No schedule with id zzzz.");
  expect(output).toContain("Usage: /schedules [pause|resume|delete <id>]");
});

test("/schedules tells the person when the API says the Schedule is gone", async () => {
  handler = (_path, method) =>
    method === "GET"
      ? Response.json(SCHEDULES)
      : Response.json({ error: "schedule not found" }, { status: 404 });

  await run("/schedules delete a1b2c3d4", "/exit");

  expect(output).toContain("schedule not found");
  expect(output).not.toContain("Deleted");
});

test("/runs prints a numbered list with short ids, status, schedule and error", async () => {
  handler = () => Response.json(RUNS);

  await run("/runs", "/exit");

  expect(requests).toEqual([{ method: "GET", path: "/runs", body: undefined }]);
  expect(output).toContain(
    "1. [99887766] failed schedule a1b2c3d4 fired 2030-01-01T08:00Z: budget exceeded",
  );
  expect(output).toContain("2. [55443322] succeeded schedule ffee9988 fired 2030-01-01T07:00Z");
});

test("/runs <schedule id> filters by the full Schedule id found from a short id", async () => {
  handler = (path) => (path === "/schedules" ? Response.json(SCHEDULES) : Response.json([RUNS[0]]));

  await run("/runs a1b2c3d4", "/exit");

  expect(requests.at(-1)).toEqual({
    method: "GET",
    path: "/runs?scheduleId=a1b2c3d4-0000",
    body: undefined,
  });
  expect(output).toContain("1. [99887766] failed");
});

test("/runs says so when there is nothing to show", async () => {
  handler = () => Response.json([]);

  await run("/runs", "/exit");

  expect(output).toContain("No runs.");
});
