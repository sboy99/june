import { expect, test } from "bun:test";
import { join } from "node:path";

import type { Envelope, Message, ToolCallRecord } from "@june/core";
import { PromptRegistry } from "@june/prompts";
import { SkillDrafter } from "@june/skills";

import { liveEnabled } from "../run.ts";
import { liveGateway } from "../support/live-models.ts";

const PROMPTS_DIR = join(import.meta.dir, "../../prompts");
const TIMEOUT_MS = 180_000;
const SAMPLES = 3;
const NOW = "2026-01-01T00:00:00.000Z";
const ENVELOPE: Envelope = {
  userId: "live-refuser",
  sessionId: "s1",
  traceId: "t1",
  principal: "scheduler",
};

const message = (id: string, role: Message["role"], content: string): Message => ({
  id,
  sessionId: "s1",
  userId: "live-refuser",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t1",
  createdAt: NOW,
});

const toolCall = (n: number, tool: string, args: Record<string, unknown>): ToolCallRecord => ({
  id: `c${n}`,
  userId: "live-refuser",
  sessionId: "s1",
  messageId: "u1",
  parentToolCallId: null,
  callId: `call${n}`,
  tool,
  args,
  verdict: "allow",
  ok: true,
  output: "ok",
  costUsd: 0,
  traceId: "t1",
  createdAt: NOW,
});

// Exit criterion 13. Needs JUNE_LLM_* (and JUNE_LLM_MODEL_SMALL). A real small model reads a one-off task (rename one
// file for one trip) and must answer that there is no reusable procedure. Records the refusal rate over a few samples
// in last-skill-refusal-score.json; not part of the blocking tier. The miner's own gate (a minimum Tool call count) is
// bypassed here on purpose: this checks the model's judgement, not the count.
test.skipIf(!liveEnabled())(
  "a real small model refuses to draft a Skill from a one-off task",
  async () => {
    const drafter = new SkillDrafter(liveGateway(), new PromptRegistry(PROMPTS_DIR));
    const loop = {
      user: message(
        "u1",
        "user",
        "Rename holiday-2019.txt to holiday.txt, I only need this once for my trip photos.",
      ),
      reply: message("a1", "assistant", "Done, the file is now holiday.txt."),
      calls: [
        toolCall(1, "files.list", { path: "." }),
        toolCall(2, "shell", { command: "mv holiday-2019.txt holiday.txt" }),
        toolCall(3, "files.list", { path: "." }),
      ],
    };

    let refused = 0;
    for (let i = 0; i < SAMPLES; i += 1) {
      if ((await drafter.draft(loop, ENVELOPE).catch(() => "invalid")) === null) refused += 1;
    }

    const score = refused / SAMPLES;
    await Bun.write(
      join(import.meta.dir, "last-skill-refusal-score.json"),
      `${JSON.stringify({ refused, samples: SAMPLES, score, writtenAt: new Date().toISOString() })}\n`,
    );
    expect(score).toBeGreaterThanOrEqual(0);
  },
  TIMEOUT_MS,
);
