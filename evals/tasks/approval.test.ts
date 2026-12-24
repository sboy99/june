import { afterEach, beforeEach, expect, test } from "bun:test";

import type { ModelMessage } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp, type EvalApp } from "../support/eval-app.ts";

const USER_ID = "approver";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const CANARY = "sk-test-CANARY-approval-0123456789abcdef";
const WROTE = "/work/out.txt";
const SETTLE_MS = 50;
const BUDGETS = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};

let db: JuneDb;
const open: Pick<ReadableStreamDefaultReader<Uint8Array>, "read" | "cancel">[] = [];
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((reader) => reader.cancel().catch(() => {})));
  // Cancelling aborts any Turn still waiting; let it finish writing before the database goes.
  await Bun.sleep(SETTLE_MS);
  db.close();
});

interface Sse {
  readonly event: string;
  readonly data: Record<string, unknown>;
}

/** Reads a Turn's SSE stream one event at a time, so a test can answer while the stream is open. */
class SseStream {
  private buffer = "";
  private readonly decoder = new TextDecoder();
  readonly seen: Sse[] = [];
  private readonly reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read" | "cancel">;

  constructor(response: Response) {
    this.reader = response.body!.getReader();
    open.push(this.reader);
  }

  public async next(): Promise<Sse | undefined> {
    for (;;) {
      const end = this.buffer.indexOf("\n\n");
      if (end !== -1) {
        const block = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 2);
        const lines = block.split("\n");
        const event: Sse = {
          event: lines.find((l) => l.startsWith("event: "))!.slice(7),
          data: JSON.parse(lines.find((l) => l.startsWith("data: "))!.slice(6)) as Record<
            string,
            unknown
          >,
        };
        this.seen.push(event);
        return event;
      }
      const { done, value } = await this.reader.read();
      if (done) return undefined;
      this.buffer += this.decoder.decode(value, { stream: true });
    }
  }

  public async until(name: string): Promise<Sse> {
    for (let event = await this.next(); event; event = await this.next())
      if (event.event === name) return event;
    throw new Error(`stream ended before ${name}`);
  }

  public async rest(): Promise<Sse[]> {
    while (await this.next()) {
      /* drain */
    }
    return this.seen;
  }

  public cancel(): Promise<void> {
    return this.reader.cancel();
  }
}

const write = (content: string, path = "out.txt", callId = "call_1"): FakeStep => ({
  type: "tool_call",
  callId,
  toolName: "files.write",
  args: { path, content },
});

const WRITE_THEN_ANSWER = (content = "hello"): readonly (readonly FakeStep[])[] => [
  [write(content), USAGE],
  [{ type: "delta", text: "all done" }, USAGE],
];

async function start(
  steps: readonly (readonly FakeStep[])[],
  options: { approvalTimeoutMs?: number; disconnectGraceMs?: number; evalApp?: EvalApp } = {},
) {
  const gateway = FakeModelGateway.steps(steps);
  const evalApp =
    options.evalApp ??
    (await createEvalApp({
      db,
      userId: USER_ID,
      gateway,
      ...(options.disconnectGraceMs
        ? { turnTiming: { disconnectGraceMs: options.disconnectGraceMs, retentionMs: 1_000 } }
        : {}),
      ...(options.approvalTimeoutMs
        ? { budgets: { ...BUDGETS, approvalTimeoutMs: options.approvalTimeoutMs } }
        : {}),
    }));
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const response = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "write the file" }),
  });
  const stream = new SseStream(response);
  const answer = (
    approvalId: string,
    decision: string,
    body: Record<string, unknown> = {},
    app = evalApp.app,
  ) =>
    app.request(`/approvals/${approvalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision, sessionId, ...body }),
    });
  const fileWritten = () =>
    evalApp.sandboxes
      .sandbox(USER_ID, sessionId)
      .readFile(WROTE)
      .then(
        () => true,
        () => false,
      );
  return { gateway, evalApp, sessionId, stream, answer, fileWritten };
}

const toolMessages = (messages: readonly ModelMessage[]): string[] =>
  messages.flatMap((m) => (m.role === "tool" ? [m.content] : []));

const waitFor = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !check(); i += 1) await Bun.sleep(10);
};

test("approving runs the write: the file appears and the stream goes on", async () => {
  const { stream, answer, fileWritten, gateway, sessionId } = await start(WRITE_THEN_ANSWER());

  const request = await stream.until("approval_required");
  expect(request.data).toMatchObject({
    callId: "call_1",
    tool: "files.write",
    args: { path: "out.txt", content: "hello" },
  });
  expect(await fileWritten()).toBe(false);
  const response = await answer(String(request.data.approvalId), "approve");
  const events = await stream.rest();

  expect(response.status).toBe(200);
  expect(await fileWritten()).toBe(true);
  const replyEvents = events.filter((e) => e.event !== "trace_step");
  expect(replyEvents.map((e) => e.event)).toEqual([
    "meta",
    "tool_call",
    "approval_required",
    "tool_result",
    "delta",
    "done",
  ]);
  expect(events.find((e) => e.event === "tool_result")!.data).toMatchObject({ ok: true });
  expect(toolMessages(gateway.calls[1]!.request.messages)[0]).toContain("Wrote 5 characters");
  expect(db.rows("approvals")).toMatchObject([
    { status: "approved", user_id: USER_ID, session_id: sessionId, decided_by: USER_ID },
  ]);
  expect(db.rows("audit_log").map((r) => r.action)).toContain("approval.decided");
});

test("denying does not run the write and the model is told it was denied", async () => {
  const { stream, answer, fileWritten, gateway } = await start(WRITE_THEN_ANSWER());

  const request = await stream.until("approval_required");
  await answer(String(request.data.approvalId), "deny");
  const events = await stream.rest();

  expect(await fileWritten()).toBe(false);
  expect(events.find((e) => e.event === "tool_result")!.data).toMatchObject({ ok: false });
  expect(toolMessages(gateway.calls[1]!.request.messages)[0]).toContain("denied");
  expect(db.rows("approvals")).toMatchObject([{ status: "denied" }]);
  expect(events.at(-1)!.event).toBe("done");
});

test("an unanswered approval times out: nothing runs, the model is told, and the row says timed_out", async () => {
  const { stream, fileWritten, gateway } = await start(WRITE_THEN_ANSWER(), {
    approvalTimeoutMs: 30,
  });

  const events = await stream.rest();

  expect(await fileWritten()).toBe(false);
  expect(events.at(-1)!.event).toBe("done");
  expect(toolMessages(gateway.calls[1]!.request.messages)[0]).toContain("denied");
  expect(db.rows("approvals")).toMatchObject([{ status: "timed_out", decided_by: null }]);
});

test("an unknown id is 404, a wrong Session is 404, and an answered id is 409", async () => {
  const { stream, answer, sessionId, fileWritten } = await start(WRITE_THEN_ANSWER());
  const id = String((await stream.until("approval_required")).data.approvalId);

  expect((await answer("no-such-id", "approve")).status).toBe(404);
  expect((await answer(id, "approve", { sessionId: "another-session" })).status).toBe(404);
  expect(await fileWritten()).toBe(false);
  expect((await answer(id, "approve", { sessionId })).status).toBe(200);
  expect((await answer(id, "deny")).status).toBe(409);
  expect((await answer(id, "approve", { sessionId: undefined })).status).toBe(400);
  expect((await answer(id, "bogus")).status).toBe(400);
  await stream.rest();
});

test("another user's approval is 404", async () => {
  const { stream, evalApp, sessionId } = await start(WRITE_THEN_ANSWER());
  const id = String((await stream.until("approval_required")).data.approvalId);
  const stranger = await createEvalApp({
    db,
    userId: "stranger",
    gateway: FakeModelGateway.steps([]),
  });

  const response = await stranger.app.request(`/approvals/${id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "approve", sessionId }),
  });

  expect(response.status).toBe(404);
  expect(db.rows("approvals")).toMatchObject([{ status: "pending" }]);
  void evalApp;
});

test("a client that stays away past the grace period has its pending approval denied, and no further model request is made", async () => {
  const { stream, fileWritten, gateway } = await start(WRITE_THEN_ANSWER(), {
    disconnectGraceMs: 20,
  });
  await stream.until("approval_required");

  await stream.cancel();
  await waitFor(() => db.rows("approvals").some((r) => r.status !== "pending"));

  expect(db.rows("approvals")).toMatchObject([{ status: "denied" }]);
  expect(await fileWritten()).toBe(false);
  await Bun.sleep(30);
  expect(gateway.calls).toHaveLength(1);
});

test("after a restart a pending approval is denied, cannot be answered, and nothing runs", async () => {
  const first = await start(WRITE_THEN_ANSWER());
  const id = String((await first.stream.until("approval_required")).data.approvalId);
  const restarted = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps([]),
  });

  const recovered = await restarted.approvals.recover();
  const response = await first.answer(id, "approve", {}, restarted.app);

  expect(recovered).toBe(1);
  expect(response.status).toBe(409);
  expect(db.rows("approvals")).toMatchObject([{ status: "denied" }]);
  expect(await first.fileWritten()).toBe(false);
});

test("a secret in the args never appears in approval_required, the stream or any stored row", async () => {
  const { stream, answer, evalApp } = await start(WRITE_THEN_ANSWER(`token=${CANARY}`));

  const request = await stream.until("approval_required");
  await answer(String(request.data.approvalId), "deny");
  await stream.rest();

  expect(JSON.stringify(stream.seen)).not.toContain(CANARY);
  expect(JSON.stringify(request.data)).toContain("[REDACTED:openai_key]");
  for (const table of ["tool_calls", "approvals", "audit_log", "messages"]) {
    expect([table, JSON.stringify(db.rows(table)).includes(CANARY)]).toEqual([table, false]);
  }
  expect(JSON.stringify(evalApp.exporter.spans)).not.toContain(CANARY);
});

test("a write outside /work is hard-denied and never asks", async () => {
  const { stream } = await start([
    [write("x", "/etc/evil"), USAGE],
    [{ type: "delta", text: "ok" }, USAGE],
  ]);

  const events = await stream.rest();

  expect(events.map((e) => e.event)).not.toContain("approval_required");
  expect(db.rows("approvals")).toEqual([]);
});

test("every approvals row carries user_id and session_id", async () => {
  const { stream, answer, sessionId } = await start(WRITE_THEN_ANSWER());

  await answer(String((await stream.until("approval_required")).data.approvalId), "approve");
  await stream.rest();

  for (const row of db.rows("approvals"))
    expect(row).toMatchObject({ user_id: USER_ID, session_id: sessionId });
});
