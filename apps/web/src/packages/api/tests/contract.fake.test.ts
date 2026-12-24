import { createFakeClient } from "../fake.ts";
import { describeContract } from "./contract.ts";
import { steppingClock } from "./manual-clock.ts";

const client = createFakeClient({ clock: steppingClock(), seed: { threads: [], schedules: [] } });

describeContract(() => client);
