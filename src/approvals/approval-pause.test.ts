import { describe, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type {
  ApprovalDecisionUpdate,
  ApprovalRecord,
  AuditEntry,
  Envelope,
  IApprovalRepository,
  JuneEvent,
  ToolCall,
} from "@june/core";

import { ApprovalPause } from "./approval-pause.ts";

/** A module may import only core, so the test carries its own repository fake. */
class InMemoryApprovalRepository implements IApprovalRepository {
  private rows: ApprovalRecord[] = [];

  public async insert(record: ApprovalRecord): Promise<void> {
    this.rows = [...this.rows, record];
  }

  public async decide(
    userId: string,
    id: string,
    update: ApprovalDecisionUpdate,
  ): Promise<boolean> {
    const target = this.rows.find(
      (r) => r.id === id && r.userId === userId && r.status === "pending",
    );
    if (!target) return false;
    this.rows = this.rows.map((r) => (r === target ? { ...r, ...update } : r));
    return true;
  }

  public async findById(userId: string, id: string): Promise<ApprovalRecord | null> {
    return this.rows.find((r) => r.id === id && r.userId === userId) ?? null;
  }

  public async listBySession(
    userId: string,
    sessionId: string,
  ): Promise<readonly ApprovalRecord[]> {
    return this.rows.filter((r) => r.userId === userId && r.sessionId === sessionId);
  }

  public async denyAllPending(decidedAt: string): Promise<readonly ApprovalRecord[]> {
    const update = { status: "denied", decidedBy: null, decidedAt } as const;
    const pending = this.rows.filter((r) => r.status === "pending");
    this.rows = this.rows.map((r) => (r.status === "pending" ? { ...r, ...update } : r));
    return pending.map((r) => ({ ...r, ...update }));
  }
}

const envelope: Envelope = { userId: "u1", sessionId: "s1", traceId: "t1", principal: "user" };
const call: ToolCall = { callId: "c1", toolName: "files.write", args: { path: "a.txt" } };
const LONG_TIMEOUT_MS = 60_000;

function setup() {
  const repo = new InMemoryApprovalRepository();
  const audit: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const auditLog = { append: async (entry: AuditEntry) => void audit.push(entry) };
  const bus = {
    publish: async (event: JuneEvent) => void events.push(event),
    subscribe: () => () => {},
  };
  const pause = new ApprovalPause(repo, auditLog, bus, fakeClock(), fakeIds());
  const open = (opts: { timeoutMs?: number; signal?: AbortSignal } = {}) =>
    pause.open(envelope, call, {
      toolCallId: "tc1",
      timeoutMs: opts.timeoutMs ?? LONG_TIMEOUT_MS,
      signal: opts.signal ?? new AbortController().signal,
    });
  return { repo, audit, events, pause, open, auditLog, bus };
}

describe("ApprovalPause", () => {
  test("opening stores a pending row owned by the user and Session", async () => {
    const { open, repo } = setup();

    const pending = await open();

    expect(await repo.findById("u1", pending.approvalId)).toMatchObject({
      status: "pending",
      userId: "u1",
      sessionId: "s1",
      toolCallId: "tc1",
    });
  });

  test("approving resolves approved, stores the decision and audits it", async () => {
    const { open, pause, repo, audit } = setup();
    const pending = await open();

    const outcome = await pause.answer(
      { userId: "u1", sessionId: "s1" },
      pending.approvalId,
      "approved",
    );

    expect(outcome).toBe("decided");
    expect(await pending.decision).toBe("approved");
    expect(await repo.findById("u1", pending.approvalId)).toMatchObject({
      status: "approved",
      decidedBy: "u1",
    });
    expect(audit.map((a) => a.action)).toEqual(["approval.decided"]);
    expect(audit[0]!.envelope).toMatchObject({ userId: "u1", sessionId: "s1" });
  });

  test("denying resolves denied", async () => {
    const { open, pause, repo } = setup();
    const pending = await open();

    await pause.answer({ userId: "u1", sessionId: "s1" }, pending.approvalId, "denied");

    expect(await pending.decision).toBe("denied");
    expect((await repo.findById("u1", pending.approvalId))?.status).toBe("denied");
  });

  test("an unknown id, another user and another Session are not found and leave the approval open", async () => {
    const { open, pause } = setup();
    const pending = await open();

    expect(await pause.answer({ userId: "u1", sessionId: "s1" }, "nope", "approved")).toBe(
      "not_found",
    );
    expect(
      await pause.answer({ userId: "u2", sessionId: "s1" }, pending.approvalId, "approved"),
    ).toBe("not_found");
    expect(
      await pause.answer({ userId: "u1", sessionId: "s2" }, pending.approvalId, "approved"),
    ).toBe("not_found");
    expect(await Promise.race([pending.decision, Promise.resolve("waiting")])).toBe("waiting");
  });

  test("answering twice is already decided and the first decision stands", async () => {
    const { open, pause } = setup();
    const pending = await open();
    await pause.answer({ userId: "u1", sessionId: "s1" }, pending.approvalId, "denied");

    expect(
      await pause.answer({ userId: "u1", sessionId: "s1" }, pending.approvalId, "approved"),
    ).toBe("already_decided");
    expect(await pending.decision).toBe("denied");
  });

  test("a timeout denies, stores timed_out, audits and publishes approval.timed_out", async () => {
    const { open, repo, audit, events } = setup();

    const pending = await open({ timeoutMs: 5 });

    expect(await pending.decision).toBe("denied");
    expect(await repo.findById("u1", pending.approvalId)).toMatchObject({
      status: "timed_out",
      decidedBy: null,
    });
    expect(audit.map((a) => a.action)).toEqual(["approval.decided"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "approval.timed_out",
      payload: { approvalId: pending.approvalId, toolCallId: "tc1" },
    });
  });

  test("an answer after the timeout is already decided", async () => {
    const { open, pause } = setup();
    const pending = await open({ timeoutMs: 5 });
    await pending.decision;

    expect(
      await pause.answer({ userId: "u1", sessionId: "s1" }, pending.approvalId, "approved"),
    ).toBe("already_decided");
  });

  test("aborting denies a pending approval", async () => {
    const { open, repo } = setup();
    const abort = new AbortController();
    const pending = await open({ signal: abort.signal });

    abort.abort();

    expect(await pending.decision).toBe("denied");
    expect((await repo.findById("u1", pending.approvalId))?.status).toBe("denied");
  });

  test("an already aborted signal denies at once", async () => {
    const { open } = setup();
    const abort = new AbortController();
    abort.abort();

    expect(await (await open({ signal: abort.signal })).decision).toBe("denied");
  });

  test("recover denies approvals a dead process left pending, audits them, and they cannot be answered", async () => {
    const { open, repo, audit, auditLog, bus } = setup();
    const pending = await open();
    const restarted = new ApprovalPause(repo, auditLog, bus, fakeClock(), fakeIds());

    const recovered = await restarted.recover();

    expect(recovered).toBe(1);
    expect((await repo.findById("u1", pending.approvalId))?.status).toBe("denied");
    expect(
      await restarted.answer({ userId: "u1", sessionId: "s1" }, pending.approvalId, "approved"),
    ).toBe("already_decided");
    expect(audit.at(-1)).toMatchObject({
      action: "approval.decided",
      envelope: { userId: "u1", sessionId: "s1" },
    });
  });
});
