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

const SKILLS = [
  {
    name: "weekly-report",
    status: "staged",
    activeVersion: null,
    latestVersion: 1,
    evalScore: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    name: "weekly-notes",
    status: "active",
    activeVersion: 2,
    latestVersion: 3,
    evalScore: 0.5,
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];
const DETAIL = {
  name: "weekly-report",
  status: "staged",
  activeVersion: null,
  shown: {
    version: 1,
    toolCeiling: ["files.read"],
    evalScore: 1,
    replay: {
      results: [{ test: "one", baselinePassed: false, withSkillPassed: true }],
      baselinePassed: 0,
      withSkillPassed: 1,
      regressions: 0,
      judge: { passed: true, reason: "clean" },
    },
  },
  diff: { base: null, files: [{ path: "SKILL.md", change: "added", patch: "+Read the file." }] },
};

let dir: string;
let server: ReturnType<typeof Bun.serve>;
let requests: Recorded[];
let handler: (path: string, method: string) => Response;
let output: string;

const run = (...input: string[]) =>
  runRepl({
    client: new ApiClient(`http://127.0.0.1:${server.port}`),
    sessionFile: join(dir, "cli-session"),
    lines: (async function* () {
      yield* input;
    })(),
    print: (text) => {
      output += text;
    },
  });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "june-cli-skills-"));
  requests = [];
  output = "";
  handler = (path, method) =>
    method === "POST"
      ? Response.json({ jobId: "j" }, { status: 202 })
      : Response.json(path === "/skills" ? SKILLS : DETAIL);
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

test("/skills lists the Skills with status, active and latest Version and score", async () => {
  await run("/skills", "/exit");

  expect(requests).toEqual([{ method: "GET", path: "/skills", body: undefined }]);
  expect(output).toContain("1. weekly-report staged none active, latest v1, score 1");
  expect(output).toContain("2. weekly-notes active active v2, latest v3, score 0.5");
});

test("/skills show prints the replay results and the diff", async () => {
  await run("/skills show weekly-r", "/exit");

  expect(requests.at(-1)).toMatchObject({ method: "GET", path: "/skills/weekly-report" });
  expect(output).toContain("Replay: baseline passed 0, with the skill 1, regressions 0");
  expect(output).toContain("one: baseline fail, with skill pass");
  expect(output).toContain("Judge: passed (clean)");
  expect(output).toContain("--- SKILL.md (added)\n+Read the file.");
});

test("/skills promote, reject and rollback post the action for the resolved Skill", async () => {
  await run(
    "/skills promote weekly-report",
    "/skills reject weekly-report",
    "/skills rollback weekly-notes 1",
    "/exit",
  );

  const posts = requests.filter((r) => r.method === "POST");
  expect(posts).toEqual([
    { method: "POST", path: "/skills/weekly-report/promote", body: {} },
    { method: "POST", path: "/skills/weekly-report/reject", body: {} },
    { method: "POST", path: "/skills/weekly-notes/rollback", body: { version: 1 } },
  ]);
  expect(output).toContain("Asked the worker to promote weekly-report.");
});

test("/skills with an ambiguous prefix, an unknown name or a bad action changes nothing", async () => {
  await run(
    "/skills promote weekly",
    "/skills promote nope",
    "/skills explode weekly-report",
    "/exit",
  );

  expect(requests.filter((r) => r.method === "POST")).toEqual([]);
  expect(output).toContain("More than one skill starts with weekly.");
  expect(output).toContain("No skill named nope.");
  expect(output).toContain("Usage: /skills");
});
