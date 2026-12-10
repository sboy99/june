import { canonicalJson } from "@june/core";
import type {
  Envelope,
  Feedback,
  IClock,
  IFeedbackRepository,
  IGuard,
  IMessageLog,
  ISkillRepository,
  ISkillStore,
  IToolCallRepository,
  JobRecord,
  Message,
  SkillFiles,
  SkillMinePayload,
  ToolCallRecord,
} from "@june/core";

import { draftFiles, MIN_SKILL_TESTS, SkillDraftInvalid } from "./skill-draft.ts";
import type { SkillDraft } from "./skill-draft.ts";
import type { CandidateLoop, SkillDrafter } from "./skill-drafter.ts";

/** Messages read per Turn of the Window; headroom for replies and Sessions that interleave. */
const MESSAGES_PER_TURN = 4;
/** Feedback that keeps a Loop out of mining: the user said it went wrong. */
const DISQUALIFYING: ReadonlySet<Feedback["kind"]> = new Set(["correction", "thumbs_down"]);

export interface SkillMinerDeps {
  /** Reads one Loop and proposes a draft (its gateway's `small` Tier). */
  readonly drafter: Pick<SkillDrafter, "draft">;
  readonly messages: IMessageLog;
  readonly feedback: Pick<IFeedbackRepository, "listSince">;
  readonly toolCalls: Pick<IToolCallRepository, "listBySession">;
  readonly skills: ISkillRepository;
  readonly store: ISkillStore;
  /** Gate 3 for Skill content: secret and PII checks. Anything but `allow` rejects the draft. */
  readonly gate3: IGuard;
  readonly config: { readonly minToolCalls: number };
  readonly clock: IClock;
}

/** What the miner did with one candidate Loop. */
export type MineOutcome =
  | {
      readonly turnId: string;
      readonly status: "written";
      readonly name: string;
      readonly version: number;
    }
  | { readonly turnId: string; readonly status: "none" }
  | { readonly turnId: string; readonly status: "duplicate"; readonly name: string }
  | {
      readonly turnId: string;
      readonly status: "aborted" | "rejected" | "invalid";
      readonly reason: string;
    };

/**
 * Handles a `skills.mine` job (spec decision 6). It re-reads the Window the Reflection read, keeps
 * the Turns that look like a successful multi-step Loop (at least N top-level Tool calls and no
 * Correction or thumbs-down), and asks the model about each. A draft with fewer than 2 tests is
 * aborted; the rest passes Gate 3 over `SKILL.md` and every test before anything is written, as a
 * `draft` Version. It never reads Reflection's output, and every read is scoped to the job's user.
 */
export class SkillMiner {
  private readonly clock: IClock;

  constructor(private readonly deps: SkillMinerDeps) {
    this.clock = deps.clock;
  }

  public async handle(job: JobRecord, jobEnvelope: Envelope): Promise<readonly MineOutcome[]> {
    const payload = JSON.parse(job.payload) as SkillMinePayload;
    const envelope: Envelope = { ...jobEnvelope, userId: payload.userId };
    const loops = await this.candidates(payload);
    // One at a time: two drafts of one Skill must see each other's Version.
    return loops.reduce<Promise<readonly MineOutcome[]>>(
      async (done, loop) => [...(await done), await this.mine(loop, envelope)],
      Promise.resolve([]),
    );
  }

  /** The Window's Loops that qualify: the user's own, multi-step, with no negative Feedback. */
  private async candidates(payload: SkillMinePayload): Promise<readonly CandidateLoop[]> {
    const { userId } = payload;
    const raw = await this.deps.messages.listChatSince(
      userId,
      payload.since,
      payload.turnIds.length * MESSAGES_PER_TURN,
    );
    const turns = finishedTurns(raw.filter((m) => m.userId === userId)).filter((t) =>
      payload.turnIds.includes(t.user.id),
    );
    const feedback = await this.deps.feedback.listSince(userId, payload.since ?? EPOCH);
    const blocked = new Set(feedback.filter((f) => DISQUALIFYING.has(f.kind)).map((f) => f.turnId));
    const calls = await this.loadCalls(userId, [...new Set(turns.map((t) => t.user.sessionId))]);
    return turns
      .filter((t) => !blocked.has(t.user.id))
      .map((t) => ({ ...t, calls: calls.filter((c) => c.messageId === t.user.id) }))
      .filter((loop) => loop.calls.length >= this.deps.config.minToolCalls);
  }

  /** Top-level calls only: a sub-agent's calls are its own Loop. */
  private async loadCalls(
    userId: string,
    sessionIds: readonly string[],
  ): Promise<readonly ToolCallRecord[]> {
    const perSession = await Promise.all(
      sessionIds.map((id) => this.deps.toolCalls.listBySession(userId, id)),
    );
    return perSession
      .flat()
      .filter((c) => c.userId === userId && c.parentToolCallId === null && c.verdict === "allow");
  }

  private async mine(loop: CandidateLoop, envelope: Envelope): Promise<MineOutcome> {
    const turnId = loop.user.id;
    let draft: SkillDraft | null;
    try {
      draft = await this.deps.drafter.draft(loop, envelope);
    } catch (error) {
      if (error instanceof SkillDraftInvalid)
        return { turnId, status: "invalid", reason: error.reason };
      throw error;
    }
    if (!draft) return { turnId, status: "none" };
    if (draft.tests.length < MIN_SKILL_TESTS)
      return { turnId, status: "aborted", reason: `fewer than ${MIN_SKILL_TESTS} tests` };
    const unused = draft.toolCeiling.filter((tool) => !loop.calls.some((c) => c.tool === tool));
    if (unused.length > 0)
      return {
        turnId,
        status: "invalid",
        reason: "Tool ceiling names a tool the Loop did not use",
      };
    const files = draftFiles(draft);
    if (!(await this.passesGate3(files, envelope)))
      return { turnId, status: "rejected", reason: "Gate 3 did not allow the draft" };
    return this.write(turnId, draft, files, envelope.userId);
  }

  private async passesGate3(files: SkillFiles, envelope: Envelope): Promise<boolean> {
    const verdicts = await Promise.all(
      Object.values(files).map((content) => this.deps.gate3.check({ gate: 3, envelope, content })),
    );
    return verdicts.every((v) => v.action === "allow");
  }

  /** Commits the files, then indexes the Version; the Skill keeps its status when it already exists. */
  private async write(
    turnId: string,
    draft: SkillDraft,
    files: SkillFiles,
    userId: string,
  ): Promise<MineOutcome> {
    const { skills, store } = this.deps;
    const existing = await skills.find(userId, draft.name);
    const versions = await skills.listVersions(userId, draft.name);
    const latest = existing ? await store.read(userId, draft.name) : null;
    if (latest && canonicalJson(latest) === canonicalJson(files))
      return { turnId, status: "duplicate", name: draft.name };

    const version = Math.max(0, ...versions.map((v) => v.version)) + 1;
    const gitSha = await store.commitVersion(userId, draft.name, files);
    const now = this.clock.now().toISOString();
    await skills.save(
      existing
        ? { ...existing, updatedAt: now }
        : {
            userId,
            name: draft.name,
            status: "draft",
            activeVersion: null,
            createdAt: now,
            updatedAt: now,
          },
    );
    await skills.addVersion({
      userId,
      skillName: draft.name,
      version,
      gitSha,
      toolCeiling: draft.toolCeiling,
      evalScore: null,
      replay: null,
      createdAt: now,
    });
    return { turnId, status: "written", name: draft.name, version };
  }
}

const EPOCH = "1970-01-01T00:00:00.000Z";

interface FinishedTurn {
  readonly user: Message;
  readonly reply: Message;
}

/** Pairs each user message with the next message of its Session when that is an assistant reply. */
function finishedTurns(messages: readonly Message[]): readonly FinishedTurn[] {
  return messages.flatMap((user, i) => {
    if (user.role !== "user") return [];
    const reply = messages.slice(i + 1).find((m) => m.sessionId === user.sessionId);
    return reply?.role === "assistant" ? [{ user, reply }] : [];
  });
}
