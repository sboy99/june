import { fillPrompt } from "@june/core";
import type { Envelope, ISandbox, ModelMessage, Policy, SkillReplayTestResult } from "@june/core";

import type { SkillDraftTest } from "../skill-draft.ts";
import type { StagingEnvelopes } from "./staging-envelopes.ts";
import type { SkillStagerDeps } from "./types.ts";
import { workPath } from "./work-path.ts";

export type ReplayRunnerDeps = Pick<SkillStagerDeps, "loop" | "sandboxes" | "prompts">;

/** Replays Skill tests in fresh Sandboxes, each without and with the Skill body. */
export class ReplayRunner {
  constructor(
    private readonly deps: ReplayRunnerDeps,
    private readonly envelopes: Pick<StagingEnvelopes, "forUser">,
  ) {}

  /** One test at a time: replays share the model and Sandbox capacity, and a run's cost should not spike. */
  public async runAll(
    userId: string,
    tests: readonly SkillDraftTest[],
    policy: Policy,
    body: string,
  ): Promise<readonly SkillReplayTestResult[]> {
    const results: SkillReplayTestResult[] = [];
    for (const test of tests) results.push(await this.replayTest(userId, test, policy, body));
    return results;
  }

  private async replayTest(
    userId: string,
    test: SkillDraftTest,
    policy: Policy,
    body: string,
  ): Promise<SkillReplayTestResult> {
    const baseline = await this.replay(userId, test, policy, null);
    const withSkill = await this.replay(userId, test, policy, body);
    return { test: test.name, baselinePassed: baseline, withSkillPassed: withSkill };
  }

  /** One run in a fresh Sandbox seeded from the test; the Sandbox is disposed afterwards. */
  private async replay(
    userId: string,
    test: SkillDraftTest,
    policy: Policy,
    body: string | null,
  ): Promise<boolean> {
    const envelope = this.envelopes.forUser(userId);
    const sandbox = this.deps.sandboxes.forSession(envelope);
    try {
      for (const [path, content] of Object.entries(test.workspace))
        await sandbox.writeFile(workPath(path)!, content);
      const answer = await this.answer(envelope, this.contextFor(test.prompt, body), policy);
      return await this.holds(test, sandbox, answer);
    } finally {
      await sandbox.dispose();
    }
  }

  /** The replay instructions, with the Skill body in its guidance block when the replay is the one with the Skill. */
  private contextFor(prompt: string, body: string | null): readonly ModelMessage[] {
    const instructions = this.deps.prompts.get("skill-replay").text;
    const guidance =
      body === null
        ? ""
        : `\n\n${fillPrompt(this.deps.prompts.get("skill-guidance").text, { BODY: body })}`;
    return [
      { role: "system", content: `${instructions}${guidance}` },
      { role: "user", content: prompt },
    ];
  }

  private async answer(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
  ): Promise<string> {
    let answer = "";
    for await (const event of this.deps.loop.run(
      envelope,
      context,
      policy,
      new AbortController().signal,
    )) {
      if (event.type === "delta") answer += event.text;
      // Text before a Tool call is narration; the answer is what follows the last one.
      else if (event.type === "tool_call") answer = "";
    }
    return answer;
  }

  private async holds(test: SkillDraftTest, sandbox: ISandbox, answer: string): Promise<boolean> {
    const checks = await Promise.all(
      test.assertions.map(async (a) => {
        if (a.kind === "output_contains") return answer.includes(a.text);
        const content = await sandbox.readFile(workPath(a.path)!).catch(() => null);
        if (content === null) return false;
        return a.kind === "file_exists" || content.includes(a.text);
      }),
    );
    return checks.every(Boolean);
  }
}
