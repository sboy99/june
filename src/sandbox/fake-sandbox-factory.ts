import type { Envelope, ISandbox, ISandboxFactory } from "@june/core";
import { FakeSandbox, type FakeSandboxOptions } from "./fake-sandbox.ts";

/** One FakeSandbox per Session, so files written in one Turn are there in the next. For tests and hard Evals. */
export class FakeSandboxFactory implements ISandboxFactory {
  private readonly sandboxes = new Map<string, FakeSandbox>();

  constructor(private readonly options: FakeSandboxOptions = {}) {}

  forSession(envelope: Envelope): ISandbox {
    return this.sandbox(envelope.userId, envelope.sessionId);
  }

  /** The Session's sandbox, for assertions. */
  sandbox(userId: string, sessionId: string): FakeSandbox {
    const key = `${userId}/${sessionId}`;
    const existing = this.sandboxes.get(key);
    if (existing) return existing;
    const created = new FakeSandbox(this.options);
    this.sandboxes.set(key, created);
    return created;
  }
}
