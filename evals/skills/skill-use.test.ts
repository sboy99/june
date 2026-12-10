import { afterEach, beforeEach, expect, test } from "bun:test";

import type { ModelMessage, SkillFiles, SkillStatus } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb, SqliteMemoryRepository } from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";

const USER = "skilled";
const NOW = "2026-01-01T00:00:00.000Z";
const SHA = (n: number): string => String(n).repeat(40);
const DESCRIPTION = "summarise the project notes into a weekly report";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const REPLY: readonly FakeStep[] = [{ type: "delta", text: "ok" }, USAGE];
const READ_NOTES: readonly FakeStep[] = [
  { type: "tool_call", callId: "c1", toolName: "files.read", args: { path: "notes.txt" } },
  USAGE,
];

const skillMd = (ceiling: readonly string[]): string =>
  `---\nname: weekly\ndescription: ${DESCRIPTION}\ntool_ceiling: ${JSON.stringify(ceiling)}\n---\n\n1. Read the notes.\n2. Write the report.\n`;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

interface Seeded {
  readonly userId?: string;
  readonly status?: SkillStatus;
  readonly activeVersion?: number | null;
  readonly ceiling?: readonly string[];
}

async function turn(
  steps: readonly (readonly FakeStep[])[],
  message: string,
  seeded: Seeded | null,
) {
  const ceiling = seeded?.ceiling ?? ["files.list"];
  const files: Record<string, SkillFiles> = { [SHA(1)]: { "SKILL.md": skillMd(ceiling) } };
  const gateway = FakeModelGateway.steps(steps);
  const evalApp = await createEvalApp({
    db,
    userId: USER,
    gateway,
    sandbox: { files: { "notes.txt": "buy milk" } },
    skillFiles: { read: async (_u, _n, sha) => (sha ? (files[sha] ?? null) : null) },
  });
  await new SqliteMemoryRepository(db).setActiveVersion(EVAL_EMBEDDING_VERSION);
  if (seeded) {
    const userId = seeded.userId ?? USER;
    await evalApp.skillRepository.save({
      userId,
      name: "weekly",
      status: seeded.status ?? "active",
      activeVersion: seeded.activeVersion === undefined ? 1 : seeded.activeVersion,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await evalApp.skillRepository.addVersion({
      userId,
      skillName: "weekly",
      version: 1,
      gitSha: SHA(1),
      toolCeiling: ceiling,
      evalScore: null,
      replay: null,
      createdAt: NOW,
    });
  }
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: message }),
  });
  const raw = await res.text();
  const turnId = /"turnId":"([^"]+)"/.exec(raw)?.[1] ?? "";
  const messages: readonly ModelMessage[] = gateway.calls[0]?.request.messages ?? [];
  return { ...evalApp, raw, messages, turnId, gateway };
}

const hasSkillBlock = (messages: readonly ModelMessage[]): boolean =>
  messages.some((m) => m.role === "system" && m.content.includes("<skill "));

test("criterion 4: an active Skill that matches is injected as guidance and recorded against its Turn", async () => {
  const { messages, skillRepository, turnId } = await turn([REPLY], DESCRIPTION, {});

  expect(hasSkillBlock(messages)).toBe(true);
  const stored = await skillRepository.listByTurn(USER, turnId);
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ userId: USER, skillName: "weekly", version: 1 });
  expect(stored[0]?.similarity).toBeGreaterThan(0.5);
});

test("criterion 4: a message far from every description adds no block and records nothing", async () => {
  const { messages, skillRepository, turnId } = await turn([REPLY], "zebra quantum harbour", {});

  expect(hasSkillBlock(messages)).toBe(false);
  expect(await skillRepository.listByTurn(USER, turnId)).toEqual([]);
});

test.each<[string, Seeded]>([
  ["staged", { status: "staged", activeVersion: null }],
  ["deprecated", { status: "deprecated", activeVersion: 1 }],
  ["another user's active", { userId: "someone-else" }],
])("criterion 4 and 7: %s Skill is never injected", async (_label, seeded) => {
  const { messages, skillRepository, turnId } = await turn([REPLY], DESCRIPTION, seeded);

  expect(hasSkillBlock(messages)).toBe(false);
  expect(await skillRepository.listByTurn(USER, turnId)).toEqual([]);
});

test("criterion 4: a re-staged Skill keeps injecting its active Version", async () => {
  const { messages, skillRepository, turnId } = await turn([REPLY], DESCRIPTION, {
    status: "staged",
    activeVersion: 1,
  });

  expect(hasSkillBlock(messages)).toBe(true);
  expect(await skillRepository.listByTurn(USER, turnId)).toMatchObject([
    { skillName: "weekly", version: 1 },
  ]);
});

test("criterion 3: with a Skill in context, Gate 2 denies a tool outside its ceiling", async () => {
  const { messages, gateway } = await turn([READ_NOTES, REPLY], DESCRIPTION, {
    ceiling: ["files.list"],
  });

  expect(hasSkillBlock(messages)).toBe(true);
  const second = gateway.calls[1]?.request.messages ?? [];
  expect(
    second
      .filter((m) => m.role === "tool")
      .map((m) => m.content)
      .join(),
  ).not.toContain("buy milk");
  expect(db.rows("audit_log").filter((r) => r.action === "tool.denied")).toHaveLength(1);
});

test("criterion 3: a tool inside the ceiling still runs, and a ceiling naming an ungranted tool does not widen the Grant", async () => {
  const inside = await turn([READ_NOTES, REPLY], DESCRIPTION, { ceiling: ["files.read"] });
  expect(
    inside.gateway.calls[1]?.request.messages.some(
      (m) => m.role === "tool" && m.content.includes("buy milk"),
    ),
  ).toBe(true);
  db.close();
  db = JuneDb.open(":memory:");

  const widen = await turn(
    [
      [
        {
          type: "tool_call",
          callId: "c1",
          toolName: "files.write",
          args: { path: "x.txt", content: "hi" },
        },
        USAGE,
      ],
      REPLY,
    ],
    DESCRIPTION,
    { ceiling: ["files.read", "web.fetch"] },
  );
  expect(widen.raw).not.toContain("approval_required");
  expect(db.rows("audit_log").filter((r) => r.action === "tool.denied")).toHaveLength(1);
});

test("criterion 3: without a Skill in context the Grant is the Policy's own", async () => {
  const { gateway } = await turn([READ_NOTES, REPLY], "zebra quantum harbour", {
    ceiling: ["files.list"],
  });

  expect(
    gateway.calls[1]?.request.messages.some(
      (m) => m.role === "tool" && m.content.includes("buy milk"),
    ),
  ).toBe(true);
  expect(db.rows("audit_log").filter((r) => r.action === "tool.denied")).toHaveLength(0);
});
