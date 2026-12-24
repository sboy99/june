import type { FakeSeed, SeedMessage } from "../packages/api/fake.ts";

const LONG_THREAD_MESSAGES = 2000;
const MINUTE_MS = 60_000;

const replies = [
  "Copy.",
  "We go the drainage line. It's slow, and it's quiet.",
  "Limping means slow and loud. We don't take Route 9. Choir's rooted across the overpass, thirty, swaying.\n\n2.4 km. About ninety minutes at her pace. Gate opens at dusk, so we have room.",
];

/** Every kind of row, of uneven heights, so that the list has to measure them. */
function message(index: number, createdAt: string): SeedMessage {
  const turn = Math.floor(index / 2);
  if (index % 2 === 0) {
    return { role: "user", content: `Waypoint ${turn + 1}. What's ahead?`, createdAt };
  }
  const reply: SeedMessage = {
    role: "assistant",
    content: replies[turn % replies.length] ?? "",
    createdAt,
  };
  if (turn % 25 === 24) return { ...reply, kind: "warn" };
  if (turn % 4 !== 0) return reply;
  return {
    ...reply,
    toolCalls: [
      { tool: "memory.recall", args: { query: "overpass, pharmacy" }, durationMs: 200 },
      { tool: "route.plan", args: { avoid: ["choir", "weepers"] }, durationMs: 1400 },
    ],
    diff: [{ kind: "did", text: "route marked" }],
  };
}

function longThreads(now: number): FakeSeed {
  const at = (minutesAgo: number) => new Date(now - minutesAgo * MINUTE_MS).toISOString();
  return {
    threads: [
      {
        id: "long",
        title: "The long walk",
        messages: Array.from({ length: LONG_THREAD_MESSAGES }, (_, index) =>
          message(index, at(LONG_THREAD_MESSAGES - index)),
        ),
      },
      {
        id: "short",
        title: "Depot",
        messages: [{ role: "user", content: "How full?", createdAt: at(LONG_THREAD_MESSAGES + 1) }],
      },
    ],
  };
}

/** What `?seed=long` asks the fake to start from. For trying out long threads in development. */
export function seedFromSearch(search: string): FakeSeed | undefined {
  return new URLSearchParams(search).get("seed") === "long" ? longThreads(Date.now()) : undefined;
}
