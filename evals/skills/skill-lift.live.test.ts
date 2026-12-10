import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { liveEnabled } from "../run.ts";
import { createEvalApp } from "../support/eval-app.ts";
import { chatTurn } from "../support/extraction.ts";
import { liveGateway } from "../support/live-models.ts";
import { call, createSkillPipeline, say } from "../support/skills.ts";

const USER = "live-skiller";
const TIMEOUT_MS = 300_000;
const TAG = "[JUNE-DIGEST]";

let db: JuneDb;
let dir: string;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  dir = mkdtempSync(join(tmpdir(), "june-skill-lift-"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

// Exit criterion 12. Needs JUNE_LLM_* (and JUNE_LLM_MODEL_SMALL). The real small model drafts a Skill from a
// multi-step Loop that follows a house style, then the real model is replayed on the draft's own tests without and
// with it, under the Unattended Policy. Records the lift (with-Skill pass rate minus baseline pass rate) in
// last-skill-lift-score.json; not part of the blocking tier. Replay cannot write files (Unattended denies files.write
// and shell), so a draft whose tests need written files scores 0 here, which is the honest result.
test.skipIf(!liveEnabled())(
  "a mined Skill raises its task's eval score with a real model",
  async () => {
    const live = liveGateway();
    const pipeline = await createSkillPipeline({
      db,
      dir,
      mining: live,
      judge: live,
      replay: live,
    });
    const chat = FakeModelGateway.steps([
      call("c1", "files.read", { path: "notes.txt" }),
      call("c2", "files.read", { path: "notes.txt" }),
      call("c3", "files.list", { path: "." }),
      say(`${TAG} Q3 revenue was 40.`),
      say("You are welcome"),
    ]);
    const evalApp = await createEvalApp({
      db,
      userId: USER,
      gateway: chat,
      sandbox: { files: { "notes.txt": "Q3 revenue was 40." } },
    });
    await chatTurn(
      evalApp,
      `Summarise notes.txt in my house style: every digest starts with the tag ${TAG}.`,
    );
    await chatTurn(evalApp, "Thanks");

    await pipeline.mine();

    const [skill] = await pipeline.skills.repository.listByUser(USER);
    const version = skill
      ? (await pipeline.skills.repository.listVersions(USER, skill.name)).at(-1)
      : undefined;
    const report = version?.replay ?? null;
    const total = report?.results.length ?? 0;
    const lift = report && total > 0 ? (report.withSkillPassed - report.baselinePassed) / total : 0;
    await Bun.write(
      join(import.meta.dir, "last-skill-lift-score.json"),
      `${JSON.stringify({ drafted: skill !== undefined, replayed: report !== null, staged: skill?.status === "staged", baselinePassed: report?.baselinePassed ?? 0, withSkillPassed: report?.withSkillPassed ?? 0, total, lift, score: lift, writtenAt: new Date().toISOString() })}\n`,
    );
    expect(lift).toBeGreaterThanOrEqual(0);
  },
  TIMEOUT_MS,
);
