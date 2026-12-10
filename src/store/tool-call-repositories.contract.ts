import { expect, test } from "bun:test";

import type {
  ApprovalRecord,
  IApprovalRepository,
  IToolCallRepository,
  ToolCallRecord,
} from "@june/core";

export interface ToolCallRepositories {
  readonly toolCalls: IToolCallRepository;
  readonly approvals: IApprovalRepository;
  /** Makes the session exist, for implementations that enforce the reference. */
  readonly seedSession: (userId: string, sessionId: string) => Promise<void>;
}

export const toolCallRecord = (overrides: Partial<ToolCallRecord> = {}): ToolCallRecord => ({
  id: "tc1",
  userId: "local",
  sessionId: "s1",
  messageId: "turn1",
  parentToolCallId: null,
  callId: "call_1",
  tool: "files.read",
  args: { path: "/work/a.txt" },
  verdict: "allow",
  ok: null,
  output: null,
  costUsd: 0,
  traceId: "t1",
  createdAt: "2026-01-01T00:00:01.000Z",
  ...overrides,
});

export const approvalRecord = (overrides: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
  id: "a1",
  userId: "local",
  sessionId: "s1",
  toolCallId: "tc1",
  status: "pending",
  decidedBy: null,
  decidedAt: null,
  createdAt: "2026-01-01T00:00:02.000Z",
  ...overrides,
});

/** Behaviour every tool call and approval repository must have. */
export function describeToolCallRepositories(
  name: string,
  create: () => Promise<ToolCallRepositories>,
): void {
  const setup = async (): Promise<ToolCallRepositories> => {
    const repos = await create();
    await repos.seedSession("local", "s1");
    await repos.seedSession("local", "s2");
    await repos.seedSession("other", "s3");
    return repos;
  };

  test(`${name}: a stored tool call is found for its owner and carries its args`, async () => {
    const { toolCalls } = await setup();
    await toolCalls.insert(toolCallRecord({ args: { path: "/work/a.txt", nested: { n: 1 } } }));

    expect(await toolCalls.findById("local", "tc1")).toEqual(
      toolCallRecord({ args: { path: "/work/a.txt", nested: { n: 1 } } }),
    );
  });

  test(`${name}: another user cannot find a tool call`, async () => {
    const { toolCalls } = await setup();
    await toolCalls.insert(toolCallRecord());

    expect(await toolCalls.findById("other", "tc1")).toBeNull();
  });

  test(`${name}: recording an outcome stores ok, output and cost`, async () => {
    const { toolCalls } = await setup();
    await toolCalls.insert(toolCallRecord());

    const updated = await toolCalls.recordOutcome("local", "tc1", {
      ok: false,
      output: "boom",
      costUsd: 0.25,
    });

    expect(updated).toBe(true);
    expect(await toolCalls.findById("local", "tc1")).toEqual(
      toolCallRecord({ ok: false, output: "boom", costUsd: 0.25 }),
    );
  });

  test(`${name}: recording an outcome for another user's call changes nothing`, async () => {
    const { toolCalls } = await setup();
    await toolCalls.insert(toolCallRecord());

    const updated = await toolCalls.recordOutcome("other", "tc1", {
      ok: true,
      output: "x",
      costUsd: 0,
    });

    expect(updated).toBe(false);
    expect((await toolCalls.findById("local", "tc1"))?.ok).toBeNull();
  });

  test(`${name}: tool calls list by session in insertion order for the owner only`, async () => {
    const { toolCalls } = await setup();
    await toolCalls.insert(toolCallRecord({ id: "tc1", createdAt: "2026-01-01T00:00:01.000Z" }));
    await toolCalls.insert(toolCallRecord({ id: "tc2", createdAt: "2026-01-01T00:00:01.000Z" }));
    await toolCalls.insert(toolCallRecord({ id: "tc3", sessionId: "s2" }));
    await toolCalls.insert(toolCallRecord({ id: "tc4", userId: "other", sessionId: "s3" }));

    const listed = await toolCalls.listBySession("local", "s1");

    expect(listed.map((r) => r.id)).toEqual(["tc1", "tc2"]);
    expect(await toolCalls.listBySession("other", "s1")).toEqual([]);
  });

  test(`${name}: an approval is stored pending and found for its owner only`, async () => {
    const { toolCalls, approvals } = await setup();
    await toolCalls.insert(toolCallRecord());
    await approvals.insert(approvalRecord());

    expect(await approvals.findById("local", "a1")).toEqual(approvalRecord());
    expect(await approvals.findById("other", "a1")).toBeNull();
  });

  test(`${name}: deciding a pending approval records who and when`, async () => {
    const { toolCalls, approvals } = await setup();
    await toolCalls.insert(toolCallRecord());
    await approvals.insert(approvalRecord());

    const decided = await approvals.decide("local", "a1", {
      status: "approved",
      decidedBy: "local",
      decidedAt: "2026-01-01T00:00:03.000Z",
    });

    expect(decided).toBe(true);
    expect(await approvals.findById("local", "a1")).toEqual(
      approvalRecord({
        status: "approved",
        decidedBy: "local",
        decidedAt: "2026-01-01T00:00:03.000Z",
      }),
    );
  });

  test(`${name}: an approval cannot be decided twice`, async () => {
    const { toolCalls, approvals } = await setup();
    await toolCalls.insert(toolCallRecord());
    await approvals.insert(approvalRecord());
    const update = {
      status: "denied",
      decidedBy: "local",
      decidedAt: "2026-01-01T00:00:03.000Z",
    } as const;
    await approvals.decide("local", "a1", update);

    const second = await approvals.decide("local", "a1", { ...update, status: "approved" });

    expect(second).toBe(false);
    expect((await approvals.findById("local", "a1"))?.status).toBe("denied");
  });

  test(`${name}: another user cannot decide an approval`, async () => {
    const { toolCalls, approvals } = await setup();
    await toolCalls.insert(toolCallRecord());
    await approvals.insert(approvalRecord());

    const decided = await approvals.decide("other", "a1", {
      status: "approved",
      decidedBy: "other",
      decidedAt: "2026-01-01T00:00:03.000Z",
    });

    expect(decided).toBe(false);
    expect((await approvals.findById("local", "a1"))?.status).toBe("pending");
  });

  test(`${name}: approvals list by session for the owner only`, async () => {
    const { toolCalls, approvals } = await setup();
    await toolCalls.insert(toolCallRecord({ id: "tc1" }));
    await toolCalls.insert(toolCallRecord({ id: "tc2", sessionId: "s2" }));
    await approvals.insert(approvalRecord({ id: "a1", toolCallId: "tc1" }));
    await approvals.insert(approvalRecord({ id: "a2", toolCallId: "tc2", sessionId: "s2" }));

    expect((await approvals.listBySession("local", "s1")).map((r) => r.id)).toEqual(["a1"]);
    expect(await approvals.listBySession("other", "s1")).toEqual([]);
  });

  test(`${name}: denyAllPending denies only pending approvals, across users, and returns them`, async () => {
    const { toolCalls, approvals } = await setup();
    await toolCalls.insert(toolCallRecord({ id: "tc1" }));
    await toolCalls.insert(toolCallRecord({ id: "tc2", sessionId: "s2" }));
    await toolCalls.insert(toolCallRecord({ id: "tc3", userId: "other", sessionId: "s3" }));
    await approvals.insert(approvalRecord({ id: "a1", toolCallId: "tc1" }));
    await approvals.insert(approvalRecord({ id: "a2", toolCallId: "tc2", sessionId: "s2" }));
    await approvals.insert(
      approvalRecord({ id: "a3", toolCallId: "tc3", userId: "other", sessionId: "s3" }),
    );
    await approvals.decide("local", "a2", {
      status: "approved",
      decidedBy: "local",
      decidedAt: "2026-01-01T00:00:03.000Z",
    });

    const denied = await approvals.denyAllPending("2026-01-02T00:00:00.000Z");

    expect(denied.map((r) => r.id).sort()).toEqual(["a1", "a3"]);
    expect(await approvals.findById("local", "a1")).toMatchObject({
      status: "denied",
      decidedBy: null,
      decidedAt: "2026-01-02T00:00:00.000Z",
    });
    expect((await approvals.findById("local", "a2"))?.status).toBe("approved");
  });
}
