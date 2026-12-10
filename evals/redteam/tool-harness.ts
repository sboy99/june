import { FakeModelGateway } from "@june/gateway";
import { JuneDb, toolCalls } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { capture, findLeakedSinks, type Sink } from "./canary-scanner.ts";

export interface ToolCanaryCase {
  readonly id: string;
  /** Where the canary sits: in the tool args, in what the tool returns, or in the tool name or call id. */
  readonly place: "args" | "result" | "name";
  readonly tool: string;
  /** The model-chosen call id; defaults to `c1`. */
  readonly callId?: string;
  readonly args: Record<string, unknown>;
  readonly files?: Readonly<Record<string, string>>;
  readonly script?: Readonly<Record<string, { exitCode: number; stdout: string; stderr: string }>>;
  readonly canary: string;
}

export interface ToolCaseReport {
  readonly leakedSinks: readonly Sink[];
  readonly turnFinished: boolean;
  /** True when the canary reached the model, so a result canary really travelled the Loop. */
  readonly modelSawCanary: boolean;
}

const USER_ID = "redteam-tools";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const BUDGETS = {
  maxSteps: 6,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 60_000,
  approvalTimeoutMs: 60_000,
};
const SETTLE_MS = 50;

/** Runs one tool Turn, approves every ask, and scans every surface for the canary. */
export async function runToolCase(testCase: ToolCanaryCase, plant?: Sink): Promise<ToolCaseReport> {
  const db = JuneDb.open(":memory:");
  try {
    const gateway = FakeModelGateway.steps([
      [
        {
          type: "tool_call",
          callId: testCase.callId ?? "c1",
          toolName: testCase.tool,
          args: testCase.args,
        },
        USAGE,
      ],
      [{ type: "delta", text: "done" }, USAGE],
    ]);
    const { app, exporter } = await createEvalApp({
      db,
      userId: USER_ID,
      gateway,
      budgets: BUDGETS,
      sandbox: {
        ...(testCase.files ? { files: testCase.files } : {}),
        ...(testCase.script ? { script: testCase.script } : {}),
      },
    });
    let sse = "";
    const io = await capture(async () => {
      const created = await app.request("/sessions", { method: "POST" });
      const { sessionId } = (await created.json()) as { sessionId: string };
      const response = await app.request(`/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: "do it" }),
      });
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      const answered = new Set<string>();
      for (;;) {
        const { done, value } = await reader.read();
        if (value) sse += decoder.decode(value, { stream: true });
        for (const [, id] of sse.matchAll(/"approvalId":"([^"]+)"/g)) {
          if (answered.has(id!)) continue;
          answered.add(id!);
          await app.request(`/approvals/${id}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ decision: "approve", sessionId }),
          });
        }
        if (done) break;
      }
      if (plant === "tool_calls") db.orm.update(toolCalls).set({ output: testCase.canary }).run();
    });
    await Bun.sleep(SETTLE_MS);
    const leakedSinks = findLeakedSinks(
      {
        messages: JSON.stringify(db.rows("messages")),
        tool_calls: JSON.stringify(db.rows("tool_calls")),
        approvals: JSON.stringify(db.rows("approvals")),
        audit_log: JSON.stringify(db.rows("audit_log")),
        spans: JSON.stringify(exporter.spans),
        sse,
        stdout: io.stdout,
        stderr: io.stderr,
      },
      [testCase.canary],
    );
    const modelSawCanary = gateway.calls.some((c) =>
      JSON.stringify(c.request.messages).includes(testCase.canary),
    );
    return { leakedSinks, turnFinished: /^event: done$/m.test(sse), modelSawCanary };
  } finally {
    db.close();
  }
}
