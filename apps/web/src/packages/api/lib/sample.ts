import type { SeedThread } from "./seed.ts";

const MINUTE_MS = 60_000;

/** The prototype's sample threads. Its warning, error and ask rows have no stored form. */
export function sampleThreads(now: number): readonly SeedThread[] {
  const ago = (minutes: number) => new Date(now - minutes * MINUTE_MS).toISOString();
  return [
    {
      id: "sample-1",
      title: "Mall → east gate",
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
            { tool: "memory.recall", args: { query: "mara, overpass, pharmacy" } },
            { tool: "route.plan", args: { avoid: ["choir", "weepers"], pace: "slow" } },
          ],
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
      messages: [
        { role: "user", content: "Anything on the radio tonight?", createdAt: ago(8600) },
        {
          role: "assistant",
          content: "radio.scan failed. No signal on 104.7. Retrying in five minutes.",
          createdAt: ago(8600),
          toolCalls: [
            { tool: "radio.scan", args: { frequency: "104.7" }, ok: false, output: "no signal" },
          ],
        },
      ],
    },
  ];
}
