import type { Envelope, ISandbox, ISandboxFactory, SandboxProfile } from "@june/core";

import { FakeSandbox, type FakeSandboxOptions } from "./fake-sandbox.ts";

/** One FakeSandbox per Session, so files written in one Turn are there in the next. For tests and hard Evals. */
export class FakeSandboxFactory implements ISandboxFactory {
  private readonly sandboxes = new Map<string, FakeSandbox>();

  constructor(private readonly options: FakeSandboxOptions = {}) {}

  /** Profiles requested so far, in order. Tests use it to prove a networked Sandbox was (not) asked for. */
  readonly requestedProfiles: SandboxProfile[] = [];

  public forSession(envelope: Envelope, profile: SandboxProfile = "default"): ISandbox {
    this.requestedProfiles.push(profile);
    return this.sandbox(envelope.userId, envelope.sessionId, profile);
  }

  /** The Session's sandbox, for assertions. */
  public sandbox(
    userId: string,
    sessionId: string,
    profile: SandboxProfile = "default",
  ): FakeSandbox {
    const key = `${userId}/${sessionId}/${profile}`;
    const existing = this.sandboxes.get(key);
    if (existing) return existing;
    const created = new FakeSandbox(this.options);
    this.sandboxes.set(key, created);
    return created;
  }
}
