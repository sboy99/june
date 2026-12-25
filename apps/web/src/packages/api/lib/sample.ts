import type { SeedMemory, SeedRun, SeedSchedule, SeedThread, SeedTrace } from "./seed.ts";
import { FAKE_MODEL } from "./timing.ts";

const MINUTE_MS = 60_000;

/** The prototype's sample threads. Its ask row has no stored form. */
export function sampleThreads(now: number): readonly SeedThread[] {
  const ago = (minutes: number) => new Date(now - minutes * MINUTE_MS).toISOString();
  return [
    {
      id: "sample-1",
      title: "Mall → east gate",
      live: true,
      state: {
        threat: { choir: 30, weepers: 4, crowned: 0 },
        legs: [
          { name: "loading dock", status: "done" },
          { name: "drainage line", status: "current" },
          { name: "rail cut", status: "ahead" },
          { name: "east gate", status: "ahead" },
        ],
      },
      messages: [
        {
          role: "user",
          content:
            "Need to get from the mall to the Cordwall east gate. Two of us. Mara's limping.",
          createdAt: ago(14),
        },
        {
          role: "assistant",
          content:
            "Limping means slow and loud. We don't take Route 9. Choir's rooted across the overpass, thirty, swaying. We go the drainage line.\n\n2.4 km. About ninety minutes at her pace. Gate opens at dusk, so we have room.",
          createdAt: ago(2),
          toolCalls: [
            {
              tool: "memory.recall",
              args: { query: "mara, overpass, pharmacy" },
              durationMs: 200,
            },
            {
              tool: "route.plan",
              args: { avoid: ["choir", "weepers"], pace: "slow" },
              durationMs: 1400,
            },
          ],
          diff: [
            { kind: "did", text: "pharmacy marked no-go" },
            { kind: "cost", text: "forty minutes" },
          ],
          chord: "[ Em — C — G — D ]",
        },
        {
          role: "assistant",
          kind: "warn",
          content: "Choir ahead, twenty, swaying. Weeper scent on the wind. Long way, quiet.",
          createdAt: ago(1),
        },
      ],
    },
    {
      id: "sample-2",
      title: "Depot cache audit and the argument about space",
      messages: [
        {
          role: "user",
          content: "How much space is the depot cache taking?",
          createdAt: ago(2900),
        },
        {
          role: "assistant",
          content:
            "Three stored routes, all older than the flood. Two cross ground the Choir holds now. Dead weight.",
          createdAt: ago(2900),
        },
      ],
    },
    {
      id: "sample-3",
      title: "Radio tower recon, night two",
      failed: true,
      messages: [
        { role: "user", content: "Anything on the radio tonight?", createdAt: ago(8600) },
        {
          role: "assistant",
          kind: "error",
          content: "radio.scan failed. No signal on 104.7. Retrying in five minutes.",
          createdAt: ago(8600),
          toolCalls: [
            {
              tool: "radio.scan",
              args: { frequency: "104.7" },
              ok: false,
              output: "no signal",
              durationMs: 5000,
            },
          ],
        },
      ],
    },
  ];
}

const SAMPLE_MEMORIES = [
  ["mara: left ankle, day 3", "semantic", 0.9, 30],
  ["pharmacy: no-go, weepers", "semantic", 0.8, 800],
  ["overpass: choir rooted, ~30", "episodic", 0.7, 15],
  ["east gate: opens at dusk", "semantic", 0.85, 200],
  ["kessel st: water tap works, mornings only", "semantic", 0.6, 3000],
  ["depot cache: 3 routes, pre-flood", "episodic", 0.3, 2900],
  ["you: walk point, hate the dark", "semantic", 0.5, 9000],
] as const;

export function sampleMemories(now: number): readonly SeedMemory[] {
  return SAMPLE_MEMORIES.map(([content, kind, importance, minutes], index) => ({
    id: `sample-memory-${index + 1}`,
    content,
    kind,
    importance,
    createdAt: new Date(now - minutes * MINUTE_MS).toISOString(),
  }));
}

export function sampleSchedules(): readonly SeedSchedule[] {
  return [
    {
      id: "sample-schedule-1",
      name: "Wind watch",
      cron: "*/15 * * * *",
      prompt: "Check the wind and say where our scent carries.",
      sessionId: "sample-1",
    },
    {
      id: "sample-schedule-2",
      name: "Radio scan",
      cron: "0 */2 * * *",
      prompt: "Scan 104.7 and 98.1 for voices.",
      sessionId: "sample-3",
    },
    {
      id: "sample-schedule-3",
      name: "Dusk check",
      cron: "0 17 * * *",
      prompt: "Thirty minutes before dusk, say whether we reach the gate in time.",
      sessionId: "sample-1",
    },
    {
      id: "sample-schedule-4",
      name: "Memory compact",
      cron: "30 3 * * *",
      prompt: "Merge duplicate memories and drop expired ones.",
      status: "paused",
      sessionId: "sample-2",
    },
  ];
}

export function sampleRuns(now: number): readonly SeedRun[] {
  const ago = (minutes: number) => new Date(now - minutes * MINUTE_MS).toISOString();
  return [
    {
      id: "sample-run-1",
      scheduleId: "sample-schedule-1",
      status: "succeeded",
      startedAt: ago(9),
    },
    {
      id: "sample-run-2",
      scheduleId: "sample-schedule-2",
      status: "failed",
      error: "No signal on 104.7.",
      startedAt: ago(52),
    },
    {
      id: "sample-run-3",
      scheduleId: "sample-schedule-1",
      status: "succeeded",
      startedAt: ago(24),
    },
  ];
}

const PROMPT = "Need to get from the mall to the Cordwall east gate. Two of us. Mara's limping.";

type SampleStep = Omit<SeedTrace["steps"][number], "id" | "status" | "rows"> & {
  readonly rows: Readonly<Record<string, string>>;
};

const SAMPLE_STEPS: readonly SampleStep[] = [
  {
    kind: "input",
    name: "Your message",
    startMs: 0,
    durationMs: 50,
    rows: { "gate 1": "pass", chars: String(PROMPT.length) },
    code: PROMPT,
  },
  {
    kind: "context",
    name: "Build context",
    startMs: 50,
    durationMs: 150,
    rows: { memories: "3", history: "1 message" },
    code: "mara: left ankle, day 3\npharmacy: no-go, weepers\noverpass: choir rooted, ~30",
  },
  {
    kind: "llm",
    name: "Plan",
    startMs: 200,
    durationMs: 900,
    rows: {
      model: FAKE_MODEL,
      "tokens in": "1240",
      "tokens out": "64",
      latency: "900 ms",
      "stop reason": "tool_use",
    },
    code: 'memory.recall {"query":"mara, overpass, pharmacy"}\nroute.plan {"pace":"slow"}',
  },
  {
    kind: "tool",
    name: "memory.recall",
    callId: "sample-1-m2-c1",
    startMs: 1100,
    durationMs: 200,
    rows: { "gate 2": "allow", latency: "200 ms" },
    code: '{"query":"mara, overpass, pharmacy"}\n\n3 memories',
  },
  {
    kind: "tool",
    name: "route.plan",
    callId: "sample-1-m2-c2",
    startMs: 1300,
    durationMs: 1400,
    rows: { "gate 2": "allow", latency: "1400 ms" },
    code: '{"avoid":["choir","weepers"],"pace":"slow"}\n\ndrainage line, 2.4 km',
  },
  {
    kind: "llm",
    name: "Answer",
    startMs: 2700,
    durationMs: 1000,
    rows: {
      model: FAKE_MODEL,
      "tokens in": "1530",
      "tokens out": "118",
      latency: "1000 ms",
      "stop reason": "end_turn",
    },
    code: "Limping means slow and loud. We don't take Route 9.",
  },
  {
    kind: "state",
    name: "UPDATE pharmacy",
    startMs: 3700,
    durationMs: 100,
    rows: { "gate 3": "pass" },
    code: "pharmacy marked no-go",
  },
  {
    kind: "context",
    name: "gate4",
    startMs: 3800,
    durationMs: 0,
    rows: { "gate 4": "pass" },
  },
  {
    kind: "reply",
    name: "Reply",
    startMs: 3800,
    durationMs: 200,
    rows: { "reply.partial": "false" },
    code: "2.4 km. About ninety minutes at her pace.",
  },
];

/** The trace of the first sample thread's reply. */
export function sampleTraces(now: number): readonly SeedTrace[] {
  return [
    {
      id: "sample-1-m2-trace",
      sessionId: "sample-1",
      prompt: PROMPT,
      startedAt: new Date(now - 14 * MINUTE_MS).toISOString(),
      steps: SAMPLE_STEPS.map(({ rows, ...step }, index) => ({
        ...step,
        id: `sample-step-${index + 1}`,
        status: "ok",
        rows: Object.entries(rows).map(([key, value]) => ({ key, value })),
      })),
    },
  ];
}
