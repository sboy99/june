import type { StreamEvent } from "@june/contracts/stream";
import { expect, test } from "vitest";
import { createFakeClient } from "../fake.ts";
import { manualClock, steppingClock } from "./manual-clock.ts";
import { APPROVED_TURN } from "./tool-turns.ts";

/** Runs the asked Turn, calling `onApproved` as soon as its ask has been approved. */
async function approvedTurn(
  clock = manualClock(),
  onApproved = async (_: () => Promise<void>) => {},
) {
  const client = createFakeClient({ seed: {}, clock, turns: [APPROVED_TURN] });
  const { sessionId } = await client.threads.create();
  await client.messages.send(sessionId, { text: APPROVED_TURN.message });
  const events: StreamEvent[] = [];
  let approvedAt = 0;
  let answeredAt = 0;
  for await (const event of client.stream(sessionId)) {
    events.push(event);
    if (event.type === "approval_required") {
      approvedAt = clock.now();
      await client.approvals.decide(event.approvalId, { sessionId, decision: "approve" });
      await onApproved(async () => {
        await client.cancel(sessionId);
      });
    }
    if (event.type === "tool_result") answeredAt = clock.now();
  }
  const [stored] = (await client.messages.list(sessionId)).items;
  const traceId = events.flatMap((event) => (event.type === "meta" ? [event.traceId] : []))[0];
  const steps = traceId ? await client.traces.get(traceId) : [];
  const step = steps.find((each) => each.kind === "tool");
  return { events, stored, step, took: answeredAt - approvedAt };
}

test("an approved call takes as long as its trace says", async () => {
  const { step, took } = await approvedTurn(steppingClock());

  expect(step?.durationMs).toBeGreaterThan(0);
  expect(took).toBe(step?.durationMs);
});

test("a Stop on an approved call lets it finish", async () => {
  const { events, stored, step } = await approvedTurn(steppingClock(), (cancel) => cancel());

  expect(events.find((event) => event.type === "tool_result")).toMatchObject({ ok: true });
  expect(events.at(-1)).toMatchObject({ type: "done", stopReason: "cancelled" });
  expect(stored?.toolCalls).toMatchObject([{ verdict: "ask", ok: true }]);
  expect(step?.status).toBe("ok");
});
