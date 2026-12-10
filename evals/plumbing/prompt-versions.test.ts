import { afterEach, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fakeClock } from "@june/core";
import type { Envelope } from "@june/core";
import { ModelGateway, type ModelStreamProvider } from "@june/gateway";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { PromptRegistry } from "@june/prompts";
import { SkillJudge } from "@june/skills";
import { JuneDb, SqliteAuditLog } from "@june/store";

const REAL_PROMPTS = join(import.meta.dir, "../../prompts");
const envelope: Envelope = {
  userId: "u1",
  sessionId: "s1",
  traceId: "trace-1",
  principal: "scheduler",
};
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("editing a prompt file changes the prompt version id on the next model-call span", async () => {
  // Arrange: a copy of the real prompts, a real gateway and tracer, and a judge that reads the `skill-judge` prompt.
  const dir = mkdtempSync(join(tmpdir(), "june-prompts-eval-"));
  dirs.push(dir);
  cpSync(REAL_PROMPTS, dir, { recursive: true });
  const provider: ModelStreamProvider = {
    async *stream() {
      yield { type: "delta", text: '{"ok":true,"reason":"clean"}' };
      yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1 }, model: "tiny" };
    },
  };
  const db = JuneDb.open(":memory:");
  try {
    const exporter = new InMemorySpanExporter();
    const clock = fakeClock();
    const gateway = new ModelGateway(
      provider,
      { main: "big", small: "tiny" },
      new Tracer(exporter, clock),
      clock,
      {
        audit: new SqliteAuditLog(db),
      },
    );
    const registry = new PromptRegistry(dir);
    const judge = new SkillJudge(gateway, registry);

    // Act
    await judge.check("1. Read the notes.", envelope);
    writeFileSync(join(dir, "skill-judge.md"), `${registry.get("skill-judge").text}\nBe strict.`);
    await judge.check("1. Read the notes.", envelope);

    // Assert
    const versions = exporter.spans
      .filter((span) => span.name === "chat")
      .map((span) => span.attributes["prompt.version_id"]);
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatch(/^[0-9a-f]{12}$/);
    expect(versions[1]).toBe(registry.get("skill-judge").versionId);
    expect(versions[1]).not.toBe(versions[0]);
  } finally {
    db.close();
  }
});
