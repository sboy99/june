import type { IClock, IIdGenerator, IMemoryRepository, IMemoryWriter, MemoryOp } from "@june/core";
import type { SessionManager } from "@june/session";

export interface SeedDeps {
  readonly userId: string;
  readonly users: { upsert(userId: string, createdAt: string): Promise<void> };
  readonly sessions: SessionManager;
  readonly memories: IMemoryRepository;
  readonly writer: IMemoryWriter;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface SeedResult {
  /** False when the user already had memories: nothing was added. */
  readonly seeded: boolean;
  readonly memories: number;
  readonly sessionId?: string;
}

const SAMPLE_CONVERSATION = [
  {
    user: "Hi, I'm planning a trip to Lisbon in May.",
    reply: "Lisbon in May is lovely. Do you want ideas for food, sights or day trips?",
  },
  {
    user: "Mostly food. I'm vegetarian.",
    reply:
      "Noted: I'll keep it vegetarian. Try the pastel de nata at Manteigaria and the veggie dishes at Ao 26.",
  },
];

const SAMPLE_MEMORIES: readonly {
  kind: "semantic" | "episodic";
  content: string;
  importance: number;
}[] = [
  { kind: "semantic", content: "The user is vegetarian.", importance: 0.8 },
  { kind: "semantic", content: "The user prefers short, direct answers.", importance: 0.6 },
  { kind: "episodic", content: "The user is planning a trip to Lisbon in May.", importance: 0.5 },
];

const SEED_CONFIDENCE = 0.9;

/** Loads a small, repeatable sample: one session with a conversation and a few memories. Skips a user who already has memories. */
export async function seedSampleData(deps: SeedDeps): Promise<SeedResult> {
  const { userId, users, sessions, memories, writer, clock, ids } = deps;
  const now = clock.now().toISOString();
  await users.upsert(userId, now);
  if ((await memories.listLive(userId, now)).length > 0) return { seeded: false, memories: 0 };

  const session = await sessions.create(userId, "api");
  const traceId = ids.nextTraceId();
  for (const turn of SAMPLE_CONVERSATION) {
    await sessions.appendUser(userId, session.id, { content: turn.user, redactions: [], traceId });
    await sessions.appendAssistant(userId, session.id, {
      content: turn.reply,
      redactions: [],
      traceId,
    });
  }
  const ops: readonly MemoryOp[] = SAMPLE_MEMORIES.map((memory) => ({
    op: "add",
    memory: {
      ...memory,
      confidence: SEED_CONFIDENCE,
      provenance: { source: "user", turnId: null, traceId },
    },
  }));
  const results = await writer.apply(ops, {
    userId,
    sessionId: session.id,
    traceId,
    principal: "user",
  });
  return {
    seeded: true,
    memories: results.filter((result) => result.status === "written").length,
    sessionId: session.id,
  };
}
