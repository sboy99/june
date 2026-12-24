import { createFakeClient } from "../fake.ts";
import { describeContract } from "./contract.ts";
import { steppingClock } from "./manual-clock.ts";
import { SCRIPTED_TURNS } from "./tool-turns.ts";

const client = createFakeClient({
  clock: steppingClock(),
  seed: { threads: [], schedules: [] },
  turns: SCRIPTED_TURNS,
});

describeContract(() => client);
