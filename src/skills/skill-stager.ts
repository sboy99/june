import { posix } from "node:path";

import { fillPrompt, WORK_DIR } from "@june/core";
import type {
  Envelope,
  IClock,
  IIdGenerator,
  ILoopRunner,
  IPromptRegistry,
  ISandbox,
  ISandboxFactory,
  ISkillRepository,
  ISkillStore,
  ModelMessage,
  Policy,
  SkillFiles,
  SkillJudgement,
  SkillReplayReport,
  SkillReplayTestResult,
  SkillVersion,
  ToolRule,
} from "@june/core";

import { MIN_SKILL_TESTS, skillTestSchema } from "./skill-draft.ts";
import type { SkillDraftTest } from "./skill-draft.ts";
import type { SkillJudge } from "./skill-judge.ts";

const FRONT_MATTER = /^---\n[\s\S]*?\n---\n/;
const TEST_FILE = /^tests\/(\d+)\.json$/;

export interface SkillStagerDeps {
  readonly skills: ISkillRepository;
  readonly store: Pick<ISkillStore, "read">;
  /** The Loop that runs each replay; its Gate 2 sees the narrowed Grant of the Policy it is given. */
  readonly loop: ILoopRunner;
  /** One Sandbox per replay run. It mounts only that run's workspace, never `.june/skills` or `june.db`. */
  readonly sandboxes: ISandboxFactory;
  readonly judge: Pick<SkillJudge, "check">;
  /** The `scheduler` Policy: the Unattended rules and budgets every replay runs under. */
  readonly unattendedPolicy: Policy;
  /** `intersectGrants` from `src/guard`; injected because a module imports only core. */
  readonly intersectGrants: (a: readonly ToolRule[], b: readonly ToolRule[]) => readonly ToolRule[];
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Holds the `skill-replay` prompt. */
  readonly prompts: IPromptRegistry;
}

export interface StageRequest {
  /** The Version to stage, as the `skills.stage` job names it. */
  readonly version: number;
  /** The Grant the Skill's source Turns ran under. The Skill's Tool ceiling must fit inside it. */
  readonly creatorGrant: readonly ToolRule[];
}

/** What staging did with the Version it was asked to stage. Only `staged` changes the Skill's status. */
export type StageOutcome =
  | { readonly status: "staged"; readonly version: number; readonly report: SkillReplayReport }
  | {
      readonly status: "not_staged";
      readonly version: number;
      readonly reason: string;
      readonly report: SkillReplayReport;
    }
  | {
      readonly status: "rejected";
      readonly version: number;
      readonly reason: string;
      readonly report?: SkillReplayReport;
    }
  | { readonly status: "not_found" };

interface ReplayRun {
  readonly passed: boolean;
}

/**
 * Proves a draft Skill helps before a person sees it (spec decision 8, ADR-0009). It rejects a
 * ceiling that is not within the creator's Grant, replays each test twice in the Sandbox (without
 * and with the Skill) as an Unattended run under the Unattended Policy narrowed to the ceiling,
 * stages only a Skill that passes more tests than the baseline and regresses none, then has the
 * judge read the body. The replay results are stored on the Version either way. Every read is
 * scoped to the given user.
 */
export class SkillStager {
  private readonly clock: IClock;

  constructor(private readonly deps: SkillStagerDeps) {
    this.clock = deps.clock;
  }

  async stage(userId: string, name: string, request: StageRequest): Promise<StageOutcome> {
    const skill = await this.deps.skills.find(userId, name);
    const version = (await this.deps.skills.listVersions(userId, name)).find(
      (v) => v.version === request.version,
    );
    if (!skill || !version) return { status: "not_found" };
    const files = await this.deps.store.read(userId, name, version.gitSha);
    if (!files) return { status: "not_found" };
    const rejected = (reason: string, report?: SkillReplayReport): StageOutcome => ({
      status: "rejected",
      version: version.version,
      reason,
      ...(report ? { report } : {}),
    });

    const outside = version.toolCeiling.filter((tool) => !grantCovers(request.creatorGrant, tool));
    if (outside.length > 0)
      return rejected(`Tool ceiling exceeds the creator's Grant: ${outside.join(", ")}`);
    const tests = readTests(files);
    if (typeof tests === "string") return rejected(tests);

    const body = files["SKILL.md"]!.replace(FRONT_MATTER, "").trim();
    const policy = this.narrowedPolicy(version.toolCeiling);
    const results = await sequentially(tests, (t) => this.replayTest(userId, t, policy, body));
    const report = summarise(results, null);
    const failure = comparisonFailure(report);
    if (failure) {
      await this.store(userId, name, version, report);
      return { status: "not_staged", version: version.version, reason: failure, report };
    }

    const judge = await this.deps.judge.check(body, {
      ...this.envelope(userId),
      traceId: this.deps.ids.nextTraceId(),
    });
    const judged: SkillReplayReport = { ...report, judge };
    await this.store(userId, name, version, judged);
    if (!judge.passed) return rejected(`The judge rejected the body: ${judge.reason}`, judged);
    await this.deps.skills.save({
      ...skill,
      status: "staged",
      updatedAt: this.clock.now().toISOString(),
    });
    return { status: "staged", version: version.version, report: judged };
  }

  private async store(
    userId: string,
    name: string,
    version: SkillVersion,
    report: SkillReplayReport,
  ): Promise<void> {
    await this.deps.skills.recordReplay(
      userId,
      name,
      version.version,
      report.withSkillPassed / report.results.length,
      report,
    );
  }

  /** The Unattended Grant narrowed to the ceiling: a Skill can only narrow, never widen. */
  private narrowedPolicy(ceiling: readonly string[]): Policy {
    const ceilingGrant: readonly ToolRule[] = ceiling.map((tool) => ({ tool, verdict: "allow" }));
    return {
      ...this.deps.unattendedPolicy,
      grant: this.deps.intersectGrants(this.deps.unattendedPolicy.grant, ceilingGrant),
    };
  }

  private envelope(userId: string): Envelope {
    return {
      userId,
      sessionId: `stg-${this.deps.ids.next()}`,
      traceId: this.deps.ids.nextTraceId(),
      principal: this.deps.unattendedPolicy.principal,
    };
  }

  private async replayTest(
    userId: string,
    test: SkillDraftTest,
    policy: Policy,
    body: string,
  ): Promise<SkillReplayTestResult> {
    const baseline = await this.replay(userId, test, policy, null);
    const withSkill = await this.replay(userId, test, policy, body);
    return { test: test.name, baselinePassed: baseline.passed, withSkillPassed: withSkill.passed };
  }

  /** One run in a fresh Sandbox seeded from the test; the Sandbox is disposed afterwards. */
  private async replay(
    userId: string,
    test: SkillDraftTest,
    policy: Policy,
    body: string | null,
  ): Promise<ReplayRun> {
    const envelope = this.envelope(userId);
    const sandbox = this.deps.sandboxes.forSession(envelope);
    try {
      for (const [path, content] of Object.entries(test.workspace))
        await sandbox.writeFile(workPath(path)!, content);
      const answer = await this.answer(envelope, this.contextFor(test.prompt, body), policy);
      return { passed: await holds(test, sandbox, answer) };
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
}

/** A tool is within a Grant when its first rule that covers every call is not a deny. */
function grantCovers(grant: readonly ToolRule[], tool: string): boolean {
  const rule = grant.find((r) => r.tool === tool && r.argsPattern === undefined);
  return rule !== undefined && rule.verdict !== "deny";
}

/** The path under `/work`, or null when it would leave it. */
function workPath(path: string): string | null {
  const resolved = posix.resolve(WORK_DIR, path);
  return resolved.startsWith(`${WORK_DIR}/`) ? resolved : null;
}

/** The Version's tests in order, or the reason they cannot be used. */
function readTests(files: SkillFiles): readonly SkillDraftTest[] | string {
  if (files["SKILL.md"] === undefined) return "the Version has no SKILL.md";
  const entries = Object.keys(files)
    .map((file) => ({ file, n: Number(TEST_FILE.exec(file)?.[1]) }))
    .filter((e) => !Number.isNaN(e.n))
    .toSorted((a, b) => a.n - b.n);
  const tests: SkillDraftTest[] = [];
  for (const { file } of entries) {
    let parsed;
    try {
      parsed = skillTestSchema.safeParse(JSON.parse(files[file]!));
    } catch {
      return `${file} is not valid JSON`;
    }
    if (!parsed.success) return `${file} is not a valid test`;
    const escaping = [
      ...Object.keys(parsed.data.workspace),
      ...parsed.data.assertions.flatMap((a) => ("path" in a ? [a.path] : [])),
    ].filter((p) => workPath(p) === null);
    if (escaping.length > 0) return `${file} names a path outside the workspace`;
    tests.push(parsed.data);
  }
  return tests.length < MIN_SKILL_TESTS ? `fewer than ${MIN_SKILL_TESTS} tests` : tests;
}

async function holds(test: SkillDraftTest, sandbox: ISandbox, answer: string): Promise<boolean> {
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

function summarise(
  results: readonly SkillReplayTestResult[],
  judge: SkillJudgement | null,
): SkillReplayReport {
  return {
    results,
    baselinePassed: results.filter((r) => r.baselinePassed).length,
    withSkillPassed: results.filter((r) => r.withSkillPassed).length,
    regressions: results.filter((r) => r.baselinePassed && !r.withSkillPassed).length,
    judge,
  };
}

/** ADR-0009: more passes than the baseline and no regression, else the reason it fails. */
function comparisonFailure(report: SkillReplayReport): string | null {
  if (report.regressions > 0) return `regressed ${report.regressions} test(s) the baseline passed`;
  if (report.withSkillPassed <= report.baselinePassed)
    return `passed ${report.withSkillPassed} test(s), no more than the baseline's ${report.baselinePassed}`;
  return null;
}

/** One at a time: replays share the model and Sandbox capacity, and a run's cost should not spike. */
async function sequentially<T, R>(
  items: readonly T[],
  fn: (item: T) => Promise<R>,
): Promise<readonly R[]> {
  return items.reduce<Promise<readonly R[]>>(
    async (done, item) => [...(await done), await fn(item)],
    Promise.resolve([]),
  );
}
